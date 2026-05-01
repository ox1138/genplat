import Phaser from "phaser";

export const PLACEHOLDER_KEYS = {
  player: "ph_player",
  enemy: "ph_enemy",
  ground: "ph_ground",
  wall: "ph_wall",
  hazard: "ph_hazard",
  goal: "ph_goal",
  gridBg: "ph_grid_bg",
} as const;

const COLORS = {
  bg: 0x1e1e1e,
  gridLine: 0x2a2a2a,
  gridLineMajor: 0x353535,
  tileFill: 0x3a3a3a,
  tileBorder: 0xdddddd,
  tileSubdiv: 0x555555,
  player: 0xffffff,
  playerOutline: 0x888888,
  enemy: 0xff7a1f,
  hazard: 0xc83232,
  hazardStripe: 0x801010,
  goal: 0x39e07a,
};

export function buildPlaceholderTextures(scene: Phaser.Scene) {
  buildGroundTile(scene);
  buildWallTile(scene);
  buildHazardTile(scene);
  buildGoalTile(scene);
  buildPlayerCapsule(scene);
  buildEnemyCapsule(scene);
  buildGridBackground(scene);
}

function buildGroundTile(scene: Phaser.Scene) {
  const size = 64;
  const g = scene.add.graphics();
  g.fillStyle(COLORS.tileFill);
  g.fillRect(0, 0, size, size);
  g.lineStyle(1, COLORS.tileBorder, 1);
  g.strokeRect(0, 0, size, size);
  // corner markers — Unity transform handle look
  g.lineStyle(2, COLORS.tileBorder, 1);
  for (const [cx, cy] of [
    [0, 0], [size, 0], [0, size], [size, size],
  ]) {
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx + (cx === 0 ? 8 : -8), cy);
    g.moveTo(cx, cy);
    g.lineTo(cx, cy + (cy === 0 ? 8 : -8));
    g.strokePath();
  }
  g.lineStyle(1, COLORS.tileSubdiv, 0.5);
  for (let i = 16; i < size; i += 16) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, size);
    g.moveTo(0, i);
    g.lineTo(size, i);
    g.strokePath();
  }
  g.generateTexture(PLACEHOLDER_KEYS.ground, size, size);
  g.destroy();
}

function buildWallTile(scene: Phaser.Scene) {
  const size = 64;
  const g = scene.add.graphics();
  g.fillStyle(0x2f2f2f);
  g.fillRect(0, 0, size, size);
  g.lineStyle(1, COLORS.tileBorder, 1);
  g.strokeRect(0, 0, size, size);
  g.lineStyle(1, COLORS.tileSubdiv, 0.4);
  for (let i = 8; i < size; i += 8) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, size);
    g.strokePath();
  }
  g.generateTexture(PLACEHOLDER_KEYS.wall, size, size);
  g.destroy();
}

function buildHazardTile(scene: Phaser.Scene) {
  const size = 64;
  const g = scene.add.graphics();
  g.fillStyle(COLORS.hazard);
  g.fillRect(0, 0, size, size);
  g.lineStyle(1, COLORS.tileBorder, 1);
  g.strokeRect(0, 0, size, size);
  g.lineStyle(4, COLORS.hazardStripe, 1);
  for (let i = -size; i < size * 2; i += 12) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + size, size);
    g.strokePath();
  }
  g.generateTexture(PLACEHOLDER_KEYS.hazard, size, size);
  g.destroy();
}

function buildGoalTile(scene: Phaser.Scene) {
  const w = 64;
  const h = 96;
  const g = scene.add.graphics();
  g.fillStyle(0x0a3a1c, 0);
  g.fillRect(0, 0, w, h);
  g.lineStyle(2, COLORS.goal, 1);
  g.strokeRect(2, 2, w - 4, h - 4);
  g.lineStyle(1, COLORS.goal, 0.5);
  g.beginPath();
  g.moveTo(2, 2);
  g.lineTo(w - 2, h - 2);
  g.moveTo(w - 2, 2);
  g.lineTo(2, h - 2);
  g.strokePath();
  g.generateTexture(PLACEHOLDER_KEYS.goal, w, h);
  g.destroy();
}

function buildPlayerCapsule(scene: Phaser.Scene) {
  const w = 64;
  const h = 96;
  const g = scene.add.graphics();
  // capsule fill
  g.fillStyle(COLORS.player, 1);
  g.fillRoundedRect(16, 8, 32, 80, 16);
  g.lineStyle(2, COLORS.playerOutline, 1);
  g.strokeRoundedRect(16, 8, 32, 80, 16);
  // facing arrow
  g.fillStyle(COLORS.playerOutline, 1);
  g.beginPath();
  g.moveTo(48, 40);
  g.lineTo(58, 48);
  g.lineTo(48, 56);
  g.closePath();
  g.fillPath();
  g.generateTexture(PLACEHOLDER_KEYS.player, w, h);
  g.destroy();
}

function buildEnemyCapsule(scene: Phaser.Scene) {
  const w = 64;
  const h = 64;
  const g = scene.add.graphics();
  g.fillStyle(COLORS.enemy, 1);
  g.fillRoundedRect(18, 8, 28, 48, 12);
  g.lineStyle(2, 0xaa4a0a, 1);
  g.strokeRoundedRect(18, 8, 28, 48, 12);
  g.generateTexture(PLACEHOLDER_KEYS.enemy, w, h);
  g.destroy();
}

function buildGridBackground(scene: Phaser.Scene) {
  const size = 256;
  const g = scene.add.graphics();
  g.fillStyle(COLORS.bg, 1);
  g.fillRect(0, 0, size, size);
  g.lineStyle(1, COLORS.gridLine, 1);
  for (let i = 0; i <= size; i += 32) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, size);
    g.moveTo(0, i);
    g.lineTo(size, i);
    g.strokePath();
  }
  g.lineStyle(1, COLORS.gridLineMajor, 1);
  for (let i = 0; i <= size; i += 128) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, size);
    g.moveTo(0, i);
    g.lineTo(size, i);
    g.strokePath();
  }
  g.generateTexture(PLACEHOLDER_KEYS.gridBg, size, size);
  g.destroy();
}

export function attachLabel(
  scene: Phaser.Scene,
  target: Phaser.GameObjects.GameObject & { x: number; y: number },
  text: string,
  yOffset = -56,
): Phaser.GameObjects.Text {
  const label = scene.add.text(target.x, target.y + yOffset, text, {
    fontFamily: "ui-monospace, Menlo, Consolas, monospace",
    fontSize: "11px",
    color: "#cccccc",
    backgroundColor: "#00000080",
    padding: { x: 4, y: 2 },
  });
  label.setOrigin(0.5, 0.5);
  label.setDepth(1000);
  return label;
}
