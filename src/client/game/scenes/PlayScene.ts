import Phaser from "phaser";
import type { GameSchema } from "../../../shared/gameSchema";
import { TEST_SCHEMA } from "../../../shared/gameSchema";
import type { TileCollider } from "../../../shared/wireEvents";
import { generateLevel, type GeneratedLevel, type EnemySpec } from "../levelGenerator";
import { PLAYER_COLLISION, ENEMY_COLLISION } from "../collision";
import { PLACEHOLDER_KEYS, attachLabel, buildPlaceholderTextures } from "../placeholders";

export interface TilesetColliders {
  ground: TileCollider | null;
  hazard: TileCollider | null;
  goal: TileCollider | null;
}

const TILE = 64;

interface EnemyState {
  sprite: Phaser.Physics.Arcade.Sprite;
  spec: EnemySpec;
  label: Phaser.GameObjects.Text;
  patrolMin: number;
  patrolMax: number;
  dir: 1 | -1;
  nextJumpAt: number;
}

export class PlayScene extends Phaser.Scene {
  private schema!: GameSchema;
  private level!: GeneratedLevel;
  private player!: Phaser.Physics.Arcade.Sprite;
  private playerLabel!: Phaser.GameObjects.Text;
  private platforms!: Phaser.Physics.Arcade.StaticGroup;
  private hazards!: Phaser.Physics.Arcade.StaticGroup;
  private goalSprite!: Phaser.Physics.Arcade.Sprite;
  private goalLabel?: Phaser.GameObjects.Text;
  private bgPlaceholder?: Phaser.GameObjects.TileSprite;
  private bgImage?: Phaser.GameObjects.Image;
  private enemies: EnemyState[] = [];
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private wasd!: Record<"W" | "A" | "D" | "SPACE", Phaser.Input.Keyboard.Key>;
  private statusText!: Phaser.GameObjects.Text;
  private isDead = false;
  private hasWon = false;
  private onSchemaUpdated?: (s: GameSchema) => void;
  private onReady?: (scene: PlayScene) => void;
  private hasFiredReady = false;
  // Latest texture keys applied by hot-swap. These survive scene.restart()
  // (instance fields aren't reset by Phaser) and `create()` re-applies them
  // after buildLevel rebuilds the sprites with placeholders.
  private currentKeys: {
    ground?: string;
    hazard?: string;
    goal?: string;
    tilesetColliders?: TilesetColliders;
    // Player/enemy track all sliced frames + the version stamp so a
    // scene.restart() (or browser refresh) can rebuild the animations.
    playerFrames?: string[];
    playerVersion?: number;
    enemyFrames?: string[];
    enemyVersion?: number;
    background?: string;
  } = {};

  constructor() {
    super({ key: "PlayScene" });
  }

  private hasUsedSavedPos = false;
  private lastPosSaveAt = 0;
  private static readonly POS_KEY = "themegen-player-pos";

  init(data: {
    schema?: GameSchema;
    onSchemaUpdated?: (s: GameSchema) => void;
    onReady?: (scene: PlayScene) => void;
  }) {
    this.schema = data.schema ?? TEST_SCHEMA;
    this.onSchemaUpdated = data.onSchemaUpdated;
    if (data.onReady) this.onReady = data.onReady;
    // scene.restart() reuses this instance, so reset transient state explicitly.
    this.isDead = false;
    this.hasWon = false;
    this.enemies = [];
    // GameObjects from the previous run were destroyed by Phaser. Most refs
    // get reassigned in create()/buildLevel(), but bgImage is only ever set
    // inside swapBackground — clear it so reapplyCurrentTextures recreates
    // the image instead of poking a destroyed one.
    this.bgImage = undefined;
    this.bgPlaceholder = undefined;
  }

  create() {
    buildPlaceholderTextures(this);

    this.bgPlaceholder = this.add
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

    this.reapplyCurrentTextures();
    this.onSchemaUpdated?.(this.schema);
    if (!this.hasFiredReady) {
      this.hasFiredReady = true;
      this.onReady?.(this);
    }
  }

  private reapplyCurrentTextures() {
    const k = this.currentKeys;
    if (k.ground) {
      this.swapTileset(
        k.ground,
        k.hazard ?? k.ground,
        k.goal ?? k.hazard ?? k.ground,
        k.tilesetColliders,
      );
    }
    if (k.playerFrames && k.playerVersion !== undefined) {
      this.swapPlayer(k.playerFrames, k.playerVersion);
    }
    if (k.enemyFrames && k.enemyVersion !== undefined) {
      this.swapEnemy(k.enemyFrames, k.enemyVersion);
    }
    if (k.background) this.swapBackground(k.background);
  }

  private playerAnim(name: "idle" | "walk" | "jump" | "fall", v: number) {
    return `player_v${v}_${name}`;
  }

  private enemyAnim(name: "idle" | "move", v: number) {
    return `enemy_v${v}_${name}`;
  }

  private setAnimIfChanged(
    sprite: Phaser.Physics.Arcade.Sprite,
    animKey: string,
  ) {
    if (!this.anims.exists(animKey)) return;
    if (sprite.anims.currentAnim?.key === animKey) return;
    sprite.play(animKey);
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

  private assertTexture(key: string, label: string): boolean {
    const exists = this.textures.exists(key);
    if (!exists) {
      console.error(
        `❌ [swap] ${label}: texture "${key}" NOT in cache — Phaser will render __MISSING. Likely the load failed (404, non-PNG response, or cross-origin block). Inspect Network tab for ${key.startsWith("background_") ? "/r2/.../bg.png" : `/r2/.../...png`}.`,
      );
      return false;
    }
    const tex = this.textures.get(key);
    const src = tex?.source?.[0];
    console.log(
      `✓ [swap] ${label}: "${key}" present (${src?.width}x${src?.height}px)`,
    );
    return true;
  }

  /** Swap the texture used by every ground / hazard / goal sprite. */
  swapTileset(
    groundKey: string,
    hazardKey: string,
    goalKey: string,
    colliders?: TilesetColliders,
  ) {
    const okGround = this.assertTexture(groundKey, "tileset/ground");
    const okHazard = this.assertTexture(hazardKey, "tileset/hazard");
    const okGoal = this.assertTexture(goalKey, "tileset/goal");
    if (!okGround) return;
    this.currentKeys.ground = groundKey;
    this.currentKeys.hazard = okHazard ? hazardKey : groundKey;
    if (okGoal) this.currentKeys.goal = goalKey;
    if (colliders) this.currentKeys.tilesetColliders = colliders;

    let n = 0;
    this.platforms.children.iterate((obj) => {
      const sp = obj as Phaser.Physics.Arcade.Sprite;
      if (sp && sp.texture) {
        sp.setTexture(groundKey);
        if (colliders?.ground) applyStaticBody(sp, colliders.ground);
        n++;
      }
      return true;
    });
    let h = 0;
    this.hazards.children.iterate((obj) => {
      const sp = obj as Phaser.Physics.Arcade.Sprite;
      if (sp && sp.texture) {
        sp.setTexture(okHazard ? hazardKey : groundKey);
        if (colliders?.hazard) applyStaticBody(sp, colliders.hazard);
        h++;
      }
      return true;
    });
    if (this.goalSprite && okGoal) {
      this.goalSprite.setTexture(goalKey);
      if (colliders?.goal) applyStaticBody(this.goalSprite, colliders.goal);
    }
    console.log(
      `[swap] tileset applied: ${n} platforms→${groundKey}, ${h} hazards→${hazardKey}, goal→${goalKey}` +
        (colliders
          ? ` · colliders ground=${colliders.ground ? `${colliders.ground.w}x${colliders.ground.h}@${colliders.ground.x},${colliders.ground.y}` : "—"}, hazard=${colliders.hazard ? `${colliders.hazard.w}x${colliders.hazard.h}@${colliders.hazard.x},${colliders.hazard.y}` : "—"}, goal=${colliders.goal ? `${colliders.goal.w}x${colliders.goal.h}@${colliders.goal.x},${colliders.goal.y}` : "—"}`
          : " · colliders=default"),
    );
    this.cameras.main.shake(150, 0.003);
  }

  swapPlayer(frames: string[], version: number) {
    if (frames.length === 0 || !this.assertTexture(frames[0], "player")) return;
    this.currentKeys.playerFrames = frames;
    this.currentKeys.playerVersion = version;

    // Frame layout from prompts.ts: [idle, walk1, walk2, walk3, jump, fall].
    const idle = this.playerAnim("idle", version);
    const walk = this.playerAnim("walk", version);
    const jump = this.playerAnim("jump", version);
    const fall = this.playerAnim("fall", version);

    if (!this.anims.exists(idle)) {
      this.anims.create({
        key: idle,
        frames: [{ key: frames[0] }],
        frameRate: 1,
        repeat: -1,
      });
    }
    if (!this.anims.exists(walk) && frames.length >= 4) {
      this.anims.create({
        key: walk,
        frames: [
          { key: frames[1] },
          { key: frames[2] },
          { key: frames[3] },
          { key: frames[2] },
        ],
        frameRate: 10,
        repeat: -1,
      });
    }
    if (!this.anims.exists(jump) && frames.length >= 5) {
      this.anims.create({ key: jump, frames: [{ key: frames[4] }], frameRate: 1 });
    }
    if (!this.anims.exists(fall) && frames.length >= 6) {
      this.anims.create({ key: fall, frames: [{ key: frames[5] }], frameRate: 1 });
    }

    if (this.player) {
      this.setAnimIfChanged(this.player, idle);
      console.log(
        `[swap] player applied: v${version}, ${frames.length} frames, anims=${[idle, walk, jump, fall].filter((k) => this.anims.exists(k)).length}`,
      );
    }
  }

  swapEnemy(frames: string[], version: number) {
    if (frames.length === 0 || !this.assertTexture(frames[0], "enemy")) return;
    this.currentKeys.enemyFrames = frames;
    this.currentKeys.enemyVersion = version;

    // Frame layout: [idle, move1, move2, hit].
    const idle = this.enemyAnim("idle", version);
    const move = this.enemyAnim("move", version);

    if (!this.anims.exists(idle)) {
      this.anims.create({
        key: idle,
        frames: [{ key: frames[0] }],
        frameRate: 1,
        repeat: -1,
      });
    }
    if (!this.anims.exists(move) && frames.length >= 3) {
      this.anims.create({
        key: move,
        frames: [{ key: frames[1] }, { key: frames[2] }],
        frameRate: 6,
        repeat: -1,
      });
    }

    for (const e of this.enemies) this.setAnimIfChanged(e.sprite, move);
    console.log(
      `[swap] enemy applied: v${version}, ${frames.length} frames → ${this.enemies.length} sprites`,
    );
  }

  swapBackground(bgKey: string) {
    if (!this.assertTexture(bgKey, "background")) return;
    this.currentKeys.background = bgKey;
    if (this.bgPlaceholder) {
      this.bgPlaceholder.destroy();
      this.bgPlaceholder = undefined;
    }
    const cam = this.cameras.main;
    if (this.bgImage) {
      this.bgImage.setTexture(bgKey);
    } else {
      this.bgImage = this.add
        .image(cam.width / 2, cam.height / 2, bgKey)
        .setScrollFactor(0)
        .setDepth(-100);
    }
    this.bgImage.setDisplaySize(cam.width, cam.height);
    console.log(
      `[swap] background applied: key=${bgKey} viewport=${cam.width}x${cam.height} scrollFactor=0`,
    );
  }

  rebuildLevel(next: GameSchema) {
    this.schema = next;
    this.physics.world.gravity.y = next.physics.gravity;
    this.cameras.main.setBackgroundColor(next.assets.backgroundColor);
    this.platforms.clear(true, true);
    this.hazards.clear(true, true);
    for (const e of this.enemies) {
      e.label.destroy();
      e.sprite.destroy();
    }
    this.enemies = [];
    this.goalLabel?.destroy();
    this.goalLabel = undefined;
    this.goalSprite?.destroy();
    this.player?.destroy();
    this.playerLabel?.destroy();
    this.bgImage?.destroy();
    this.bgImage = undefined;
    if (!this.bgPlaceholder) {
      this.bgPlaceholder = this.add
        .tileSprite(0, 0, next.level.length + 2000, 1080, PLACEHOLDER_KEYS.gridBg)
        .setOrigin(0, 0)
        .setScrollFactor(0.3)
        .setDepth(-100);
    }
    this.isDead = false;
    this.hasWon = false;
    this.buildLevel();
    this.cameras.main.startFollow(this.player, true, 0.1, 0.1);
    this.reapplyCurrentTextures();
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
    this.goalLabel = attachLabel(this, this.goalSprite, "goal");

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
      const label = attachLabel(
        this,
        sprite,
        `enemy_${this.enemies.length.toString().padStart(2, "0")}`,
        -42,
      );
      this.enemies.push({
        sprite,
        spec,
        label,
        patrolMin,
        patrolMax,
        dir,
        nextJumpAt: 0,
      });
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

    // Restore saved position only on the FIRST create after game start
    // (subsequent create() calls come from scene.restart() after death and
    // should land at level spawn).
    if (!this.hasUsedSavedPos) {
      this.hasUsedSavedPos = true;
      const saved = this.readSavedPos();
      if (saved) {
        const maxX = this.schema.level.length + 800;
        if (saved.x > 96 && saved.x < maxX && saved.y > 0 && saved.y < 1000) {
          this.player.setPosition(saved.x, saved.y);
          this.cameras.main.centerOn(saved.x, saved.y);
        }
      }
    }

    this.physics.add.collider(this.player, this.platforms);
    this.physics.add.overlap(this.player, this.hazards, () => this.kill("hazard"));
    this.physics.add.overlap(this.player, this.goalSprite, () => this.win());
    this.physics.add.overlap(
      this.player,
      this.enemies.map((e) => e.sprite),
      () => this.kill("enemy"),
    );
  }

  private readSavedPos(): { x: number; y: number } | null {
    try {
      const raw = sessionStorage.getItem(PlayScene.POS_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (typeof obj?.x === "number" && typeof obj?.y === "number") return obj;
    } catch {
      /* noop */
    }
    return null;
  }

  private savePos() {
    try {
      sessionStorage.setItem(
        PlayScene.POS_KEY,
        JSON.stringify({ x: Math.round(this.player.x), y: Math.round(this.player.y) }),
      );
    } catch {
      /* noop */
    }
  }

  private clearSavedPos() {
    try {
      sessionStorage.removeItem(PlayScene.POS_KEY);
    } catch {
      /* noop */
    }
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

      const pv = this.currentKeys.playerVersion;
      if (pv !== undefined) {
        const vx = this.player.body!.velocity.x;
        const vy = this.player.body!.velocity.y;
        let anim: string;
        if (!onGround) {
          anim = vy < 0 ? this.playerAnim("jump", pv) : this.playerAnim("fall", pv);
        } else if (Math.abs(vx) > 5) {
          anim = this.playerAnim("walk", pv);
        } else {
          anim = this.playerAnim("idle", pv);
        }
        // Fall back to idle if a specific anim wasn't generated (e.g. only
        // frame_0 sliced cleanly).
        if (!this.anims.exists(anim)) anim = this.playerAnim("idle", pv);
        this.setAnimIfChanged(this.player, anim);
      }

      if (this.player.y > 1020) this.kill("fall");

      // Throttled position save (every ~750ms while alive)
      if (this.time.now > this.lastPosSaveAt + 750) {
        this.lastPosSaveAt = this.time.now;
        this.savePos();
      }
    }

    // Enemies: patrol/chase/stationary + optional canJump
    const enemyType = this.schema.enemies.type;
    const enemySpeed = this.schema.enemies.speed;
    const canJump = this.schema.enemies.canJump === true;
    const now = this.time.now;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (!e.sprite.active) continue;

      // Falloff cleanup — if an enemy somehow ended up below the world (legacy
      // state from a previous chase-without-edge-check bug), drop it.
      if (e.sprite.y > 1100) {
        e.label.destroy();
        e.sprite.destroy();
        this.enemies.splice(i, 1);
        continue;
      }

      // Keep label glued to the sprite
      e.label.setPosition(e.sprite.x, e.sprite.y - 42);

      const onGround = e.sprite.body!.blocked.down || e.sprite.body!.touching.down;

      if (enemyType === "stationary") {
        e.sprite.setVelocityX(0);
      } else if (enemyType === "chase") {
        const dx = this.player.x - e.sprite.x;
        let dir: number = Math.abs(dx) < 4 ? 0 : Math.sign(dx);
        // Don't chase off the platform — clamp direction at the patrol bounds
        if (dir < 0 && e.sprite.x <= e.patrolMin) dir = 0;
        if (dir > 0 && e.sprite.x >= e.patrolMax) dir = 0;
        e.sprite.setVelocityX(dir * enemySpeed);
        if (dir !== 0) e.sprite.setFlipX(dir < 0);
      } else {
        // patrol
        if (e.sprite.x <= e.patrolMin) e.dir = 1;
        else if (e.sprite.x >= e.patrolMax) e.dir = -1;
        e.sprite.setVelocityX(e.dir * enemySpeed);
        e.sprite.setFlipX(e.dir < 0);
      }

      // Hard position clamp — keeps jumps and momentum from carrying an enemy
      // off its host platform. Acts like invisible side walls.
      if (e.sprite.x < e.patrolMin) {
        e.sprite.x = e.patrolMin;
        if ((e.sprite.body!.velocity.x ?? 0) < 0) e.sprite.setVelocityX(0);
      } else if (e.sprite.x > e.patrolMax) {
        e.sprite.x = e.patrolMax;
        if ((e.sprite.body!.velocity.x ?? 0) > 0) e.sprite.setVelocityX(0);
      }

      if (canJump && onGround && now >= e.nextJumpAt) {
        e.sprite.setVelocityY(-360);
        e.nextJumpAt = now + 1200 + Math.random() * 1500;
      }

      const ev = this.currentKeys.enemyVersion;
      if (ev !== undefined) {
        const moving = Math.abs(e.sprite.body!.velocity.x) > 5;
        let anim = moving ? this.enemyAnim("move", ev) : this.enemyAnim("idle", ev);
        if (!this.anims.exists(anim)) anim = this.enemyAnim("idle", ev);
        this.setAnimIfChanged(e.sprite, anim);
      }
    }
  }

  private kill(reason: "enemy" | "hazard" | "fall") {
    if (this.isDead || this.hasWon) return;
    this.isDead = true;
    this.clearSavedPos();
    this.statusText.setText(`DEAD (${reason}) — press R to retry`);
    this.player.setTint(0xff4040);
    this.player.setVelocity(0, 0);
    this.player.body!.enable = false;
    this.input.keyboard!.once("keydown-R", () => this.scene.restart());
  }

  private win() {
    if (this.hasWon || this.isDead) return;
    this.hasWon = true;
    this.clearSavedPos();
    this.statusText.setText("GOAL REACHED — press R to play again");
    this.player.setTint(0x39e07a);
    this.input.keyboard!.once("keydown-R", () => this.scene.restart());
  }
}

/**
 * Apply a pixel-coordinate collider rect to a static-bodied sprite. Phaser's
 * StaticBody uses absolute world coordinates for its size+position, so after
 * setSize/setOffset we need refreshBody() to recompute the cached AABB —
 * otherwise the visual texture moves but the collision body stays where the
 * default 64×64 was.
 */
function applyStaticBody(sprite: Phaser.Physics.Arcade.Sprite, c: TileCollider) {
  const body = sprite.body as Phaser.Physics.Arcade.StaticBody | null;
  if (!body) return;
  body.setSize(c.w, c.h);
  body.setOffset(c.x, c.y);
  if (typeof (body as { updateFromGameObject?: () => void }).updateFromGameObject === "function") {
    (body as { updateFromGameObject: () => void }).updateFromGameObject();
  }
}
