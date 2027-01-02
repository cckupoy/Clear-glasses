using SpriteMaster.Configuration;
using SpriteMaster.Extensions;
using SpriteMaster.Types;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Diagnostics.CodeAnalysis;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Threading.Tasks;

namespace SpriteMaster.Tasking;

[DebuggerTypeProxy(typeof(SynchronizedTaskSchedulerDebugView))]
[DebuggerDisplay("Id={Id}, ScheduledTasks = {DebugTaskCount}")]
internal sealed class SynchronizedTaskScheduler : TaskScheduler, IDisposable {
	internal static readonly SynchronizedTaskScheduler Instance = new();

	private static bool IsMainThread => ThreadingExt.IsMainThread;

	internal sealed class TextureActionTask : Task {
		internal readonly TextureAction ActionData;
		internal readonly Priority OriginalPriority;
		internal Priority CurrentPriority;

		internal bool IsPriorityDowngraded => OriginalPriority < CurrentPriority;

		internal TextureActionTask(Action action, TextureAction actionData, Priority priority) : base(action) {
			ActionData = actionData;
			OriginalPriority = priority;
			CurrentPriority = priority;
		}
	}

	private class SynchronizedTaskSchedulerDebugView {
		private readonly SynchronizedTaskScheduler Scheduler;

		public SynchronizedTaskSchedulerDebugView(SynchronizedTaskScheduler scheduler) {
			Scheduler = scheduler;
		}

		public IEnumerable<Task> ScheduledTasks => Scheduler.GetScheduledTasks();
	}

	internal enum Priority {
		High = 0,
		Normal,
		Low
	}

	private static int PriorityCount => Enum.GetValues(typeof(Priority)).Length;

	private readonly CancellationTokenSource DisposeCancellation = new();

	public sealed class PrioritizedList<T> where T : class {
		private readonly List<T>[] InnerLists;

		internal List<T> this[Priority priority] => InnerLists[(int)priority];

		internal List<T>[] GetEnumerable() => InnerLists;

		internal bool Any {
			get {
				foreach (var innerList in InnerLists) {
					if (innerList.Count > 0) {
						return true;
					}
				}

				return false;
			}
		}

		public PrioritizedList() {
			InnerLists = new List<T>[PriorityCount];

			for (int i = 0; i < InnerLists.Length; ++i) {
				InnerLists[i] = new();
			}
		}

		internal void Clear() {
			foreach (var innerList in InnerLists) {
				innerList.Clear();
			}
		}

		internal bool TryPeek(in Span<int> processed, [NotNullWhen(true)] out T? value, out Priority priority) {
			for (int i = 0; i < InnerLists.Length; ++i) {
				var innerList = InnerLists[i];
				while (innerList.Count > processed[i]) {
					var candidate = innerList[processed[i]];
					if (candidate is TextureActionTask actionTask && actionTask.CurrentPriority != (Priority)i) {
						// Stale entry after O(1) priority change; skip lazily.
						++processed[i];
						continue;
					}
					value = candidate;
					priority = (Priority)i;
					return true;
				}
			}

			priority = Priority.Normal;
			value = null;
			return false;
		}

		internal void CopyFrom(PrioritizedList<T> other, Priority priority, int start) {
			var otherList = other[priority];
			int count = otherList.Count - start;
			if (count <= 0) {
				return;
			}

			var thisList = this[priority];

			lock (this) {
				if (thisList.Capacity < thisList.Count + count) {
					thisList.Capacity = thisList.Count + count;
				}
				for (int idx = start; idx < otherList.Count; ++idx) {
					var item = otherList[idx];
					if (item is TextureActionTask actionTask && actionTask.CurrentPriority != priority) {
						continue;
					}
					thisList.Add(item);
				}
			}
		}
	}

	private readonly record struct TaskDedupeKey(ComparableWeakReference<XTexture2D> Reference, Bounds Bounds);

	private readonly DoubleBuffer<List<Task>> PendingImmediate = new();
	private readonly DoubleBuffer<PrioritizedList<TextureActionTask>> PendingDeferred = new();
	private readonly Dictionary<TaskDedupeKey, TextureActionTask> ActiveDeferredByKey = new();

	private readonly TexelTimer TexelAverage = new();
	private int ConsecutiveSkippedFrames = 0;

	private int DebugTaskCount {
		get {
			var immediate = PendingImmediate.Both;
			var deferreds = PendingDeferred.Both;

			int count = 0;

			lock (immediate.Item1) lock (immediate.Item2) {
				count +=
					immediate.Item1.Count +
					immediate.Item2.Count;
			}

			lock (deferreds.Item1) {
				foreach (var deferred in deferreds.Item1.GetEnumerable()) {
					count += deferred.Count;
				}
			}

			lock (deferreds.Item2) {
				foreach (var deferred in deferreds.Item2.GetEnumerable()) {
					count += deferred.Count;
				}
			}

			return count;
		}
	}

	internal void Dispatch(TimeSpan remainingTime) {
		try {
			DispatchInternal(remainingTime);
		}
		catch (ThreadAbortException) {
			// Thread.ResetAbort() is obsolete and unsupported on modern .NET.
		}
		catch (OperationCanceledException) { /* do nothing */ }
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	private void InvokeTask(Task task) {
		if (task is TextureActionTask actionTask) {
			var key = new TaskDedupeKey(actionTask.ActionData.Reference, actionTask.ActionData.Bounds);
			lock (ActiveDeferredByKey) {
				if (ActiveDeferredByKey.TryGetValue(key, out var existing) && ReferenceEquals(existing, actionTask)) {
					ActiveDeferredByKey.Remove(key);
				}
			}
		}

		if (TryExecuteTask(task) || task.IsCompleted) {
			task.Dispose();
		}
	}

	private void DispatchInternal(TimeSpan remainingTime) {
		var watch = Stopwatch.StartNew();
		{
			var pendingActions = PendingImmediate.Current;
			bool invoke;
			lock (pendingActions) {
				invoke = pendingActions.Count != 0;
			}

			if (invoke) {
				PendingImmediate.Swap();
				lock (pendingActions) {
					foreach (var task in pendingActions) {
						InvokeTask(task);
					}
					pendingActions.Clear();
				}
			}
		}

		var (pendingLoads, nextPendingLoads) = PendingDeferred.Both;

		PendingDeferred.Swap();

		lock (pendingLoads) {
			if (!pendingLoads.Any) {
				ConsecutiveSkippedFrames = 0;
				return;
			}

			if (Config.AsyncScaling.ThrottledSynchronousLoads && !GameState.IsLoading) {
				// Anti-spike guard: if the frame already exceeded its budget, skip uploading for up to 2 consecutive frames
				// so overloaded frames aren't compounded with GPU upload spikes, while guaranteeing forward progress.
				if (remainingTime <= TimeSpan.Zero && ConsecutiveSkippedFrames < 2) {
					++ConsecutiveSkippedFrames;
					for (int i = 0; i < PriorityCount; ++i) {
						if (pendingLoads[(Priority)i].Count > 0) {
							nextPendingLoads.CopyFrom(pendingLoads, (Priority)i, 0);
						}
					}
					pendingLoads.Clear();
					return;
				}

				ConsecutiveSkippedFrames = 0;

				Span<int> processed = stackalloc int[PriorityCount];
				for (int i = 0; i < processed.Length; ++i) {
					processed[i] = 0;
				}

				int maxUploads = Runtime.IsAndroid ? 4 : 16;
				long maxUploadBytes = Runtime.IsAndroid ? SizesExt.AsMiB(4) : SizesExt.AsMiB(16);
				var maxUploadTime = Runtime.IsAndroid ? TimeSpan.FromMilliseconds(5.0) : TimeSpan.FromMilliseconds(10.0);
				var effectiveBudget = remainingTime > TimeSpan.Zero && remainingTime < maxUploadTime
					? remainingTime
					: maxUploadTime;

				int uploadsDone = 0;
				long bytesUploaded = 0;
				bool processFirst = true; // always process at least one once we enter the upload pass.

				while (pendingLoads.TryPeek(in processed, out var task, out var priority)) {
					if (!ProcessTask(task, watch, effectiveBudget, maxUploads, maxUploadBytes, ref uploadsDone, ref bytesUploaded, ref processFirst)) {
						break;
					}

					++processed[(int)priority];
				}

				for (int i = 0; i < processed.Length; ++i) {
					if (processed[i] < pendingLoads[(Priority)i].Count) {
						nextPendingLoads.CopyFrom(pendingLoads, (Priority)i, processed[i]);
					}
				}
			}
			else {
				ConsecutiveSkippedFrames = 0;
				for (int i = 0; i < PriorityCount; ++i) {
					var list = pendingLoads[(Priority)i];
					foreach (var task in list) {
						if (task.CurrentPriority != (Priority)i) {
							continue;
						}
						InvokeTask(task);
					}
				}
			}
			pendingLoads.Clear();
		}
	}

	internal void FlushPendingTasks() {
		foreach (var pending in PendingImmediate.UnorderedBoth) {
			lock (pending) {
				foreach (var task in pending) {
					InvokeTask(task);
				}

				pending.Clear();
			}
		}

		foreach (var pendings in PendingDeferred.UnorderedBoth) {
			lock (pendings) {
				for (int i = 0; i < PriorityCount; ++i) {
					var pending = pendings[(Priority)i];
					foreach (var task in pending) {
						if (task.CurrentPriority != (Priority)i) {
							continue;
						}
						InvokeTask(task);
					}

					pending.Clear();
				}
			}
		}

		lock (ActiveDeferredByKey) {
			ActiveDeferredByKey.Clear();
		}
	}

	private bool ProcessTask(
		TextureActionTask task,
		Stopwatch watch,
		TimeSpan budgetTime,
		int maxUploads,
		long maxUploadBytes,
		ref int uploadsDone,
		ref long bytesUploaded,
		ref bool processFirst
	) {
		var estimate = TexelAverage.Estimate(task.ActionData);
		if (!processFirst) {
			if (uploadsDone >= maxUploads || bytesUploaded >= maxUploadBytes) {
				return false;
			}
			if (watch.Elapsed >= budgetTime || (DrawState.PushedUpdateWithin(0) && watch.Elapsed + estimate > budgetTime)) {
				return false;
			}
		}

		processFirst = false;

		DrawState.IsUpdatedThisFrame = true;
		var start = watch.Elapsed;
		InvokeTask(task);
		var duration = watch.Elapsed - start;
		++uploadsDone;
		bytesUploaded += Math.Max(0, task.ActionData.Size);
		ModDiagnostics.RecordTextureUpload(duration);
		Debug.Trace($"Sprite Finished: ['{task.ActionData.Name}'] Est: {estimate.TotalMilliseconds} ms, Act: {duration.TotalMilliseconds} ms  ({task.ActionData.Size.AsDataSize()}) (budget: {budgetTime.TotalMilliseconds} ms)");
		TexelAverage.Add(task.ActionData, duration);

		return true;
	}

	protected override void QueueTask(Task task) {
		if (task is TextureActionTask actionTask) {
			QueueTask(actionTask, actionTask.CurrentPriority);
		}
		else {
			QueueTask(task, Priority.Normal);
		}
	}

	internal void QueueTask(Task task, Priority priority) {
		if (DisposeCancellation.IsCancellationRequested) {
			ThrowHelper.ThrowObjectDisposedException(GetType().Name);
			return;
		}

		if (task is TextureActionTask actionTask) {
			TextureActionTask? downgradedTask = null;
			Priority lowerPriority = priority;
			var key = new TaskDedupeKey(actionTask.ActionData.Reference, actionTask.ActionData.Bounds);

			lock (ActiveDeferredByKey) {
				if (priority != Priority.Low && ActiveDeferredByKey.TryGetValue(key, out var existing) && !existing.IsCompleted && (int)existing.CurrentPriority <= (int)priority) {
					lowerPriority = priority + 1;
					existing.CurrentPriority = lowerPriority;
					downgradedTask = existing;
				}
				ActiveDeferredByKey[key] = actionTask;
			}

			var currentDeferred = PendingDeferred.Current;
			lock (currentDeferred) {
				if (downgradedTask is not null) {
					currentDeferred[lowerPriority].Add(downgradedTask);
				}
				currentDeferred[priority].Add(actionTask);
			}
		}
		else {
			var current = PendingImmediate.Current;
			lock (current) {
				current.Add(task);
			}
		}
	}

	internal bool RestorePriority(TextureActionTask task) {
		if (task.CurrentPriority == task.OriginalPriority || task.IsCompleted) {
			return false;
		}

		var currentDeferred = PendingDeferred.Current;
		lock (currentDeferred) {
			if (task.CurrentPriority == task.OriginalPriority || task.IsCompleted) {
				return false;
			}
			task.CurrentPriority = task.OriginalPriority;
			currentDeferred[task.OriginalPriority].Add(task);
			return true;
		}
	}

	internal bool Bump(TextureActionTask task) {
		return false;
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal void QueueImmediate(Action action) {
		var task = new Task(action);
		task.Start(this);
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal TextureActionTask? QueueDeferred(Action action, TextureAction actionData, Priority priority = Priority.Normal) {
		var task = new TextureActionTask(action, actionData, priority);
		task.Start(this);
		return task;
	}

	protected override bool TryExecuteTaskInline(Task task, bool taskWasPreviouslyQueued) => IsMainThread && TryExecuteTask(task);

	protected override IEnumerable<Task> GetScheduledTasks() {
		var immediate = PendingImmediate.Both;
		var deferred = PendingDeferred.Both;

		List<Task> tasks;
		lock (immediate.Item1) lock (immediate.Item2) {
			tasks = new(immediate.Item1.Count + immediate.Item2.Count);
			tasks.AddRange(immediate.Item1);
			tasks.AddRange(immediate.Item2);
		}

		lock (deferred.Item1) {
			foreach (var list in deferred.Item1.GetEnumerable()) {
				tasks.AddRange(list);
			}
		}

		lock (deferred.Item2) {
			foreach (var list in deferred.Item2.GetEnumerable()) {
				tasks.AddRange(list);
			}
		}

		return tasks;
	}

	public void Dispose() => DisposeCancellation.Cancel();
}
