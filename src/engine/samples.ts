export interface SampleSprite {
  id: string;
  label: string;
  width: number;
  height: number;
  getImageData: () => ImageData;
}

function renderGrid(
  rows: string[],
  palette: Record<string, [number, number, number, number]>
): ImageData {
  const height = rows.length;
  const width = rows[0].length;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = rows[y];
    for (let x = 0; x < width; x++) {
      const key = row[x];
      const rgba = palette[key] ?? [0, 0, 0, 0];
      const idx = (y * width + x) * 4;
      data[idx] = rgba[0];
      data[idx + 1] = rgba[1];
      data[idx + 2] = rgba[2];
      data[idx + 3] = rgba[3];
    }
  }
  return new ImageData(data, width, height);
}

const CHICKEN_ROWS = [
  '................',
  '................',
  '.......RR.......',
  '......RRRR......',
  '......OOOO......',
  '.....OWWWWO.....',
  '.....OOWBWO.....',
  '....OOYYYYOO....',
  '...OWWOOOOOWO...',
  '..OWWWWWWWWWWO..',
  '..OWWWGGGGWWWO..',
  '..OWWGGGGGGWWO..',
  '...OWWWWWWWWO...',
  '....OOOOOOOO....',
  '.....YY..YY.....',
  '....YYY..YYY....',
];

const CHICKEN_PALETTE: Record<string, [number, number, number, number]> = {
  '.': [0, 0, 0, 0],
  O: [54, 34, 24, 255],
  W: [248, 243, 229, 255],
  G: [217, 208, 188, 255],
  R: [214, 58, 52, 255],
  Y: [242, 182, 50, 255],
  B: [30, 22, 20, 255],
};

const SWORD_ROWS = [
  '..............OO',
  '.............OCC',
  '............OCWO',
  '...........OCWBO',
  '..........OCWBO.',
  '.........OCWBO..',
  '........OCWBO...',
  '.......OCWBO....',
  '..OO..OCWBO.....',
  '.OGGOOCWBO......',
  '..OGGCWBO.......',
  '...OGGGO........',
  '..OOGGO.........',
  '.OBOGGGO........',
  'OBO..OO.........',
  'OO..............',
];

const SWORD_PALETTE: Record<string, [number, number, number, number]> = {
  '.': [0, 0, 0, 0],
  O: [29, 24, 38, 255],
  C: [204, 232, 248, 255],
  W: [120, 178, 224, 255],
  B: [64, 102, 152, 255],
  G: [232, 180, 56, 255],
};

const POTION_ROWS = [
  '................',
  '......OOOO......',
  '.....OTTTTO.....',
  '......OOOO......',
  '......OGGO......',
  '.....OGGGGO.....',
  '....OGPPPPGO....',
  '...OGPPWPPPGO...',
  '..OGPPWWPPPPGO..',
  '..OGPPPPPPPPGO..',
  '..OGPDDDDDDPGO..',
  '..OGPDDDDDDPGO..',
  '...OGDDDDDDGO...',
  '....OGGGGGGO....',
  '.....OOOOOO.....',
  '................',
];

const POTION_PALETTE: Record<string, [number, number, number, number]> = {
  '.': [0, 0, 0, 0],
  O: [38, 24, 46, 255],
  T: [173, 124, 78, 255],
  G: [208, 228, 238, 220],
  P: [232, 74, 134, 255],
  D: [164, 36, 98, 255],
  W: [255, 200, 224, 255],
};

const TREE_ROWS = [
  '......OOOO......',
  '....OOGGGGOO....',
  '...OGGLLLLGGO...',
  '..OGLLLLLLLGGO..',
  '.OGLLMMMMMMLLGO.',
  '.OGGMMMMMMMMGGO.',
  '.OGMMMMLLMMMMGO.',
  'OOGMGGGGGGGGMGOO',
  'OGGDDGGGGGGDDGGO',
  '.OODDDGGGGDDDOO.',
  '..OODDDDDDDDOO..',
  '....OOBBBBOO....',
  '.....OBBBBO.....',
  '.....OBDBBO.....',
  '....OOBDDBO.....',
  '....OOOOOOO.....',
];

const TREE_PALETTE: Record<string, [number, number, number, number]> = {
  '.': [0, 0, 0, 0],
  O: [30, 38, 28, 255],
  L: [134, 204, 78, 255],
  M: [86, 166, 68, 255],
  G: [54, 124, 58, 255],
  D: [34, 82, 46, 255],
  B: [122, 78, 48, 255],
};

const GEM_ROWS = [
  '................',
  '......OOOO......',
  '.....OAAAAO.....',
  '....OAACCCAO....',
  '...OACWWWWCAO...',
  '..OACWCCCCWCAO..',
  '.OACWCCBBCCWCAO.',
  '.OACCBBBBBBCCAO.',
  '..OACBBDDDBCAO..',
  '...OABDDDDDAO...',
  '....OADDDDAO....',
  '.....OADDAO.....',
  '......OAAO......',
  '.......OO.......',
  '................',
  '................',
];

const GEM_PALETTE: Record<string, [number, number, number, number]> = {
  '.': [0, 0, 0, 0],
  O: [22, 32, 44, 255],
  A: [56, 210, 198, 255],
  C: [126, 240, 232, 255],
  W: [232, 255, 252, 255],
  B: [28, 146, 152, 255],
  D: [18, 92, 108, 255],
};

export const SAMPLE_SPRITES: SampleSprite[] = [
  {
    id: 'chicken',
    label: 'Farm Bird',
    width: CHICKEN_ROWS[0].length,
    height: CHICKEN_ROWS.length,
    getImageData: () => renderGrid(CHICKEN_ROWS, CHICKEN_PALETTE),
  },
  {
    id: 'sword',
    label: 'Crystal Blade',
    width: SWORD_ROWS[0].length,
    height: SWORD_ROWS.length,
    getImageData: () => renderGrid(SWORD_ROWS, SWORD_PALETTE),
  },
  {
    id: 'potion',
    label: 'Berry Elixir',
    width: POTION_ROWS[0].length,
    height: POTION_ROWS.length,
    getImageData: () => renderGrid(POTION_ROWS, POTION_PALETTE),
  },
  {
    id: 'tree',
    label: 'Oak Tree',
    width: TREE_ROWS[0].length,
    height: TREE_ROWS.length,
    getImageData: () => renderGrid(TREE_ROWS, TREE_PALETTE),
  },
  {
    id: 'gem',
    label: 'Prismatic Gem',
    width: GEM_ROWS[0].length,
    height: GEM_ROWS.length,
    getImageData: () => renderGrid(GEM_ROWS, GEM_PALETTE),
  },
];
