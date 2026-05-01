import Phaser from "phaser";
import type { GameSchema } from "../../../shared/gameSchema";
import { TEST_SCHEMA } from "../../../shared/gameSchema";
import { generateLevel, type GeneratedLevel, type EnemySpec } from "../levelGenerator";
import { PLAYER_COLLISION, ENEMY_COLLISION } from "../collision";
import { PLACEHOLDER_KEYS, attachLabel, buildPlaceholderTextures } from "../placeholders";

const TILE = 64;

interface EnemyState {
  sprite: Phaser.Physics.Arcade.Sprite;
  spec: EnemySpec;
  patrolMin: number;
  patrolMax: number;
  dir: 1 | -1;
}

export class PlayScene extends Phaser.Scene {
  private schema!: GameSchema;
  private level!: GeneratedLevel;
  private player!: Phaser.Physics.Arcade.Sprite;
  private playerLabel!: Phaser.GameObjects.Text;
  private platforms!: Phaser.Physics.Arcade.StaticGroup;
  private hazards!: Phaser.Physics.Arcade.StaticGroup;
  private goalSprite!: Phaser.Physics.Arcade.Sprite;
  private enemies: EnemyState[] = [];
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private wasd!: Record<"W" | "A" | "D" | "SPACE", Phaser.Input.Keyboard.Key>;
  private statusText!: Phaser.GameObjects.Text;
  private isDead = false;
  private hasWon = false;
  private onSchemaUpdated?: (s: GameSchema) => void;

  constructor() {
    super({ key: "PlayScene" });
  }

  init(data: { schema?: GameSchema; onSchemaUpdated?: (s: GameSchema) => void }) {
    this.schema = data.schema ?? TEST_SCHEMA;
    this.onSchemaUpdated = data.onSchemaUpdated;
  }

  create() {
    buildPlaceholderTextures(this);

    this.add
      .tileSprite(0, 0, this.schema.level.length + 2000, 1080, PLACEHOLDER_KEYS.gridBg)
      .setOrigin(0, 0)
      .setScrollFactor(0.3)
      .setDepth(-100);

    this.physics.world.gravity.y = this.schema.physics.gravity;
    this.physics.world.setBounds(0, 0, this.schema.level.length + 1000, 1080);

    this.buildLevel();

    this.cursors = this.input.keyboard!.createCursorKeys();
    this.wasd = this.input.keyboard!.addKeys({
      W: Phaser.Input.Keyboard.KeyCodes.W,
      A: Phaser.Input.Keyboard.KeyCodes.A,
      D: Phaser.Input.Keyboard.KeyCodes.D,
      SPACE: Phaser.Input.Keyboard.KeyCodes.SPACE,
    }) as typeof this.wasd;

    this.cameras.main.startFollow(this.player, true, 0.1, 0.1);
    this.cameras.main.setBounds(0, 0, this.schema.level.length + 1000, 1080);
    this.cameras.main.setBackgroundColor(this.schema.assets.backgroundColor);

    this.statusText = this.add
      .text(20, 20, "", {
        fontFamily: "ui-monospace, Menlo, monospace",
        fontSize: "12px",
        color: "#39e07a",
        backgroundColor: "#00000080",
        padding: { x: 6, y: 4 },
      })
      .setScrollFactor(0)
      .setDepth(2000);

    this.onSchemaUpdated?.(this.schema);
  }

  applySchema(next: GameSchema) {
    this.schema = next;
    this.physics.world.gravity.y = next.physics.gravity;
    // Adjust enemy speeds in place
    for (const e of this.enemies) {
      const sign = e.dir;
      e.sprite.setVelocityX(sign * next.enemies.speed);
    }
    this.onSchemaUpdated?.(next);
  }

  rebuildLevel(next: GameSchema) {
    this.schema = next;
    this.physics.world.gravity.y = next.physics.gravity;
    this.cameras.main.setBackgroundColor(next.assets.backgroundColor);
    this.platforms.clear(true, true);
    this.hazards.clear(true, true);
    for (const e of this.enemies) e.sprite.destroy();
    this.enemies = [];
    this.goalSprite?.destroy();
    this.player?.destroy();
    this.playerLabel?.destroy();
    this.isDead = false;
    this.hasWon = false;
    this.buildLevel();
    this.cameras.main.startFollow(this.player, true, 0.1, 0.1);
    this.onSchemaUpdated?.(next);
  }

  private buildLevel() {
    this.level = generateLevel(this.schema);
    this.platforms = this.physics.add.staticGroup();
    this.hazards = this.physics.add.staticGroup();

    for (const p of this.level.platforms) {
      for (let i = 0; i < p.tiles; i++) {
        const t = this.platforms.create(
          p.x + i * TILE + TILE / 2,
          p.y,
          PLACEHOLDER_KEYS.ground,
        ) as Phaser.Physics.Arcade.Sprite;
        t.setOrigin(0.5, 0.5);
        // Day 1 placeholders use the full 64x64 body. The PRD's row-1 ground
        // preset (64x48 + 16y offset to skip decorative top) is enabled in Day 4
        // when AI-generated tiles actually have grass/mushrooms on top.
        t.refreshBody();
      }
    }

    for (const h of this.level.hazards) {
      const tilesWide = Math.max(1, Math.round(h.width / TILE));
      for (let i = 0; i < tilesWide; i++) {
        const hz = this.hazards.create(
          h.x + i * TILE + TILE / 2,
          h.y,
          PLACEHOLDER_KEYS.hazard,
        ) as Phaser.Physics.Arcade.Sprite;
        hz.setOrigin(0.5, 0.5);
        hz.refreshBody();
      }
    }

    this.goalSprite = this.physics.add
      .staticSprite(this.level.goalX, this.level.goalY - 24, PLACEHOLDER_KEYS.goal)
      .setOrigin(0.5, 0.5);
    attachLabel(this, this.goalSprite, "goal");

    for (const spec of this.level.enemies) {
      const sprite = this.physics.add.sprite(spec.x, spec.y, PLACEHOLDER_KEYS.enemy);
      sprite.body!.setSize(ENEMY_COLLISION.body.width, ENEMY_COLLISION.body.height);
      sprite.body!.setOffset(ENEMY_COLLISION.offset.x, ENEMY_COLLISION.offset.y);
      sprite.setCollideWorldBounds(false);
      this.physics.add.collider(sprite, this.platforms);
      const platform = this.level.platforms[spec.platformIndex];
      const patrolMin = platform.x + 16;
      const patrolMax = platform.x + platform.width - 16;
      const dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
      sprite.setVelocityX(dir * this.schema.enemies.speed);
      attachLabel(this, sprite, `enemy_${this.enemies.length.toString().padStart(2, "0")}`, -42);
      this.enemies.push({ sprite, spec, patrolMin, patrolMax, dir });
    }

    this.player = this.physics.add.sprite(
      this.level.spawnX,
      this.level.spawnY,
      PLACEHOLDER_KEYS.player,
    );
    this.player.body!.setSize(PLAYER_COLLISION.body.width, PLAYER_COLLISION.body.height);
    this.player.body!.setOffset(PLAYER_COLLISION.offset.x, PLAYER_COLLISION.offset.y);
    this.player.setCollideWorldBounds(true);
    this.playerLabel = attachLabel(this, this.player, "player", -56);

    this.physics.add.collider(this.player, this.platforms);
    this.physics.add.overlap(this.player, this.hazards, () => this.kill("hazard"));
    this.physics.add.overlap(this.player, this.goalSprite, () => this.win());
    this.physics.add.overlap(
      this.player,
      this.enemies.map((e) => e.sprite),
      () => this.kill("enemy"),
    );
  }

  update() {
    if (!this.player) return;
    this.playerLabel?.setPosition(this.player.x, this.player.y - 56);

    if (!this.isDead && !this.hasWon) {
      const left = this.cursors.left?.isDown || this.wasd.A.isDown;
      const right = this.cursors.right?.isDown || this.wasd.D.isDown;
      const jump = this.cursors.up?.isDown || this.wasd.W.isDown || this.wasd.SPACE.isDown;

      const speed = this.schema.physics.playerSpeed;
      if (left) {
        this.player.setVelocityX(-speed);
        this.player.setFlipX(true);
      } else if (right) {
        this.player.setVelocityX(speed);
        this.player.setFlipX(false);
      } else {
        this.player.setVelocityX(0);
      }

      const onGround = this.player.body!.blocked.down || this.player.body!.touching.down;
      if (jump && onGround) {
        this.player.setVelocityY(-this.schema.physics.jumpForce);
      }

      if (this.player.y > 1020) this.kill("fall");
    }

    // Enemy patrol
    for (const e of this.enemies) {
      if (!e.sprite.active) continue;
      if (this.schema.enemies.type === "stationary") {
        e.sprite.setVelocityX(0);
        continue;
      }
      if (e.sprite.x <= e.patrolMin) {
        e.dir = 1;
      } else if (e.sprite.x >= e.patrolMax) {
        e.dir = -1;
      }
      e.sprite.setVelocityX(e.dir * this.schema.enemies.speed);
      e.sprite.setFlipX(e.dir < 0);
    }
  }

  private kill(reason: "enemy" | "hazard" | "fall") {
    if (this.isDead || this.hasWon) return;
    this.isDead = true;
    this.statusText.setText(`DEAD (${reason}) — press R to retry`);
    this.player.setTint(0xff4040);
    this.player.setVelocity(0, 0);
    this.player.body!.enable = false;
    this.input.keyboard!.once("keydown-R", () => this.scene.restart());
  }

  private win() {
    if (this.hasWon || this.isDead) return;
    this.hasWon = true;
    this.statusText.setText("GOAL REACHED — press R to play again");
    this.player.setTint(0x39e07a);
    this.input.keyboard!.once("keydown-R", () => this.scene.restart());
  }
}
