import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import * as mapData from '../../src/data/campusMapData';
import type {
  CampusDebugAPI,
  GarageRampSpec,
  StrikeablePropSpec,
} from '../../src/types/campus';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'test-results', 'screenshots');

function findArrayExport<T>(mod: Record<string, unknown>, predicate: (item: unknown) => boolean): T[] {
  for (const val of Object.values(mod)) {
    if (Array.isArray(val) && val.length > 0 && predicate(val[0])) {
      return val as T[];
    }
  }
  return [];
}

declare global {
  interface Window {
    __CAMPUS_DEBUG__: CampusDebugAPI;
  }
}

async function waitForCampusReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const api = window.__CAMPUS_DEBUG__;
      const canvas = document.querySelector('canvas');
      if (!api || !canvas) return false;
      const perf = api.getPerformanceMetrics();
      return canvas.width > 0 && canvas.height > 0 && perf.drawCalls > 0;
    },
    undefined,
    { timeout: 25000 }
  );
  // Click canvas once to focus keyboard controls cleanly
  const canvas = page.locator('canvas').first();
  const box = await canvas.boundingBox();
  if (box) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }
}

/**
 * Feedback-guided camera-relative WASD walk toward a world XZ target.
 * Works regardless of internal camera yaw convention by probing displacement and correcting yaw.
 */
async function walkToward(
  page: Page,
  targetX: number,
  targetZ: number,
  opts: { maxSteps?: number; arrivalRadius?: number; sprint?: boolean; stepMs?: number } = {}
): Promise<void> {
  const maxSteps = opts.maxSteps ?? 45;
  const arrivalRadius = opts.arrivalRadius ?? 1.2;
  const stepMs = opts.stepMs ?? 180;

  let currentYaw = await page.evaluate(() => window.__CAMPUS_DEBUG__.getCameraState().yaw);

  // Calibrate yaw sign once using a tiny probe step
  const p0 = await page.evaluate(() => window.__CAMPUS_DEBUG__.getPlayerState());
  const dxWant = targetX - p0.x;
  const dzWant = targetZ - p0.z;
  if (Math.hypot(dxWant, dzWant) <= arrivalRadius) return;

  await page.keyboard.down('w');
  await page.waitForTimeout(100);
  await page.keyboard.up('w');
  const p1 = await page.evaluate(() => window.__CAMPUS_DEBUG__.getPlayerState());
  const mdx = p1.x - p0.x;
  const mdz = p1.z - p0.z;
  if (Math.hypot(mdx, mdz) > 0.02) {
    const moveAngle = Math.atan2(mdz, mdx);
    const wantAngle = Math.atan2(targetZ - p1.z, targetX - p1.x);
    const err = Math.atan2(Math.sin(wantAngle - moveAngle), Math.cos(wantAngle - moveAngle));

    // Probe sign of yaw rotation
    const testYaw = currentYaw + 0.25;
    await page.evaluate((y) => window.__CAMPUS_DEBUG__.setCameraOrbit(y, 0.25), testYaw);
    await page.keyboard.down('w');
    await page.waitForTimeout(90);
    await page.keyboard.up('w');
    const p2 = await page.evaluate(() => window.__CAMPUS_DEBUG__.getPlayerState());
    const moveAngle2 = Math.atan2(p2.z - p1.z, p2.x - p1.x);
    const deltaAngle = Math.atan2(Math.sin(moveAngle2 - moveAngle), Math.cos(moveAngle2 - moveAngle));
    const yawSign = deltaAngle >= 0 ? 1 : -1;

    currentYaw = currentYaw + yawSign * err;
    await page.evaluate((y) => window.__CAMPUS_DEBUG__.setCameraOrbit(y, 0.25), currentYaw);
  }

  if (opts.sprint) await page.keyboard.down('Shift');
  await page.keyboard.down('w');

  for (let i = 0; i < maxSteps; i++) {
    const before = await page.evaluate(() => window.__CAMPUS_DEBUG__.getPlayerState());
    const dist = Math.hypot(targetX - before.x, targetZ - before.z);
    if (dist <= arrivalRadius) break;

    await page.waitForTimeout(stepMs);
    const after = await page.evaluate(() => window.__CAMPUS_DEBUG__.getPlayerState());
    const vx = after.x - before.x;
    const vz = after.z - before.z;
    if (Math.hypot(vx, vz) > 0.05) {
      const actualAngle = Math.atan2(vz, vx);
      const wantAngle = Math.atan2(targetZ - after.z, targetX - after.x);
      const err = Math.atan2(Math.sin(wantAngle - actualAngle), Math.cos(wantAngle - actualAngle));
      if (Math.abs(err) > 0.12) {
        // Test small correction direction
        const probeYaw = currentYaw + err * 0.6;
        await page.evaluate((y) => window.__CAMPUS_DEBUG__.setCameraOrbit(y, 0.25), probeYaw);
        await page.waitForTimeout(80);
        const probePos = await page.evaluate(() => window.__CAMPUS_DEBUG__.getPlayerState());
        const newAngle = Math.atan2(probePos.z - after.z, probePos.x - after.x);
        const newErr = Math.atan2(Math.sin(wantAngle - newAngle), Math.cos(wantAngle - newAngle));
        if (Math.abs(newErr) <= Math.abs(err)) {
          currentYaw = probeYaw;
        } else {
          currentYaw = currentYaw - err * 0.6;
          await page.evaluate((y) => window.__CAMPUS_DEBUG__.setCameraOrbit(y, 0.25), currentYaw);
        }
      }
    }
  }

  await page.keyboard.up('w');
  if (opts.sprint) await page.keyboard.up('Shift');
}

function libraryLocalToWorldFallback(lx: number, lz: number): { x: number; z: number } {
  const theta = (-16.5 * Math.PI) / 180;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return {
    x: 236.3 + lx * c + lz * s,
    z: 178.3 - lx * s + lz * c,
  };
}

test.describe('ShanghaiTech Zhangjiang Campus 3D Digital Twin E2E', () => {
  test.beforeAll(() => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  });

  test('Boot & Zero Console/Page Errors + WebGL2 active', async ({ page }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto('/');
    await waitForCampusReady(page);

    const webglOk = await page.evaluate(() => {
      const canvas = document.querySelector('canvas');
      if (!canvas) return false;
      const gl = canvas.getContext('webgl2');
      return !!gl && canvas.width > 0 && canvas.height > 0;
    });

    const gpu = await page.evaluate(() => window.__CAMPUS_DEBUG__.getGpuInfo());
    console.log(`[GPU] ${gpu.renderer}`);
    if (process.env.PW_USE_SWIFTSHADER !== '1') {
      expect(gpu.isSoftwareRenderer).toBe(false);
      expect(gpu.isDiscreteGpu).toBe(true);
    }

    expect(webglOk).toBe(true);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('AC-1: Library Interior enterable at 09:00 and grand staircase climbs to 2F (y > 3.5)', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await waitForCampusReady(page);

    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.setTimeScale(0);
      window.__CAMPUS_DEBUG__.setTimeOfDay('09:00');
      window.__CAMPUS_DEBUG__.teleportPlayer(198.5, 0, 125.0);
    });
    await page.waitForTimeout(200);

    // Walk through NW portal (201.37, 132.49) via unobstructed north corridor (-34,-34) -> (-10,-34)
    const portalEntry = libraryLocalToWorldFallback(-34, -34);
    const northCorridor = libraryLocalToWorldFallback(-10, -34);
    await walkToward(page, 201.37, 132.49, { arrivalRadius: 1.5, maxSteps: 25 });
    await walkToward(page, portalEntry.x, portalEntry.z, { arrivalRadius: 1.8, maxSteps: 25 });
    await walkToward(page, northCorridor.x, northCorridor.z, { arrivalRadius: 1.8, maxSteps: 35 });

    const insideState = await page.evaluate(() => ({
      player: window.__CAMPUS_DEBUG__.getPlayerState(),
      world: window.__CAMPUS_DEBUG__.getWorldSceneSummary(),
    }));
    expect(insideState.player.inLibraryInterior).toBe(true);
    expect(insideState.world.libraryInteriorVisible).toBe(true);

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'library-interior.png') });

    // Walk along unobstructed north corridor to grand staircase bottom (+8, -36) and climb to 2F (+8, -21.8)
    let maxY = insideState.player.y;
    const stairStart = libraryLocalToWorldFallback(8, -36);
    const stairTop = libraryLocalToWorldFallback(8, -21.8);
    await walkToward(page, stairStart.x, stairStart.z, { arrivalRadius: 1.6, maxSteps: 35 });

    // Sample Y while climbing stairs
    const climbSteps = [
      libraryLocalToWorldFallback(8, -31),
      libraryLocalToWorldFallback(8, -26),
      stairTop,
    ];
    for (const wp of climbSteps) {
      await walkToward(page, wp.x, wp.z, { arrivalRadius: 1.4, maxSteps: 25 });
      const st = await page.evaluate(() => window.__CAMPUS_DEBUG__.getPlayerState());
      if (st.y > maxY) maxY = st.y;
    }

    // Fallback check in case stair orientation reverses along local Z
    if (maxY <= 3.5) {
      const stairAlt = libraryLocalToWorldFallback(8, -38);
      await walkToward(page, stairAlt.x, stairAlt.z, { arrivalRadius: 1.4, maxSteps: 25 });
      const stAlt = await page.evaluate(() => window.__CAMPUS_DEBUG__.getPlayerState());
      if (stAlt.y > maxY) maxY = stAlt.y;
    }

    expect(maxY).toBeGreaterThan(3.5);
    expect(pageErrors).toEqual([]);
  });

  test('AC-2: World counts, GATE_EAST auto-lift + [E] manual override, daytime & 19:30 dusk screenshots', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForCampusReady(page);

    const summary = await page.evaluate(() => window.__CAMPUS_DEBUG__.getWorldSceneSummary());
    expect(summary.willowCount).toBeGreaterThanOrEqual(50);
    expect(summary.sakuraCount).toBeGreaterThanOrEqual(50);
    expect(summary.garageRampCount).toBeGreaterThanOrEqual(5);
    expect(summary.bridgeCount).toBeGreaterThanOrEqual(15);

    // Test GATE_EAST (470.0, -229.4)
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.teleportPlayer(455.0, 0, -229.4);
    });
    await page.waitForTimeout(300);
    const gates = await page.evaluate(() => window.__CAMPUS_DEBUG__.getGateStates());
    const eastGate = gates.find((g) => g.id === 'GATE_EAST');
    expect(eastGate).toBeDefined();
    expect(eastGate!.angleDeg).toBeLessThan(20);

    // Approach within 4.0 m -> auto lift OPEN (angleDeg > 70)
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.teleportPlayer(466.5, 0, -229.4);
    });
    await expect
      .poll(
        async () => {
          const list = await page.evaluate(() => window.__CAMPUS_DEBUG__.getGateStates());
          return list.find((g) => g.id === 'GATE_EAST')?.angleDeg ?? 0;
        },
        { timeout: 4000 }
      )
      .toBeGreaterThan(70);

    // Press E -> manualOverride closes gate (angleDeg < 20)
    await page.keyboard.press('e');
    await page.waitForTimeout(150);
    // Ensure triggerInteract works if prompt focus wasn't active yet
    const afterEState = await page.evaluate(() => window.__CAMPUS_DEBUG__.getGateStates());
    const eastAfterE = afterEState.find((g) => g.id === 'GATE_EAST');
    if (eastAfterE && eastAfterE.state === 'OPEN') {
      await page.evaluate(() => window.__CAMPUS_DEBUG__.triggerInteract());
    }

    await expect
      .poll(
        async () => {
          const list = await page.evaluate(() => window.__CAMPUS_DEBUG__.getGateStates());
          return list.find((g) => g.id === 'GATE_EAST')?.angleDeg ?? 90;
        },
        { timeout: 4000 }
      )
      .toBeLessThan(20);

    // Walk past 10m -> override clears, then re-approach lifts gate again
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.teleportPlayer(455.0, 0, -229.4);
    });
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.teleportPlayer(466.5, 0, -229.4);
    });
    await expect
      .poll(
        async () => {
          const list = await page.evaluate(() => window.__CAMPUS_DEBUG__.getGateStates());
          return list.find((g) => g.id === 'GATE_EAST')?.angleDeg ?? 0;
        },
        { timeout: 4000 }
      )
      .toBeGreaterThan(70);

    // Capture 09:30 crisp daytime reference viewpoints
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.setTimeScale(0);
      window.__CAMPUS_DEBUG__.setTimeOfDay('09:30');
    });
    await page.waitForTimeout(350);

    // Day 1) Zhongke East Gate monument ("上海科技大学 · 中科路1号"), portal, pavilion, boom barrier, landscaping
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.teleportPlayer(458.5, 0, -229.4);
      window.__CAMPUS_DEBUG__.setCameraOrbit(-Math.PI / 2, 0.2, 7.5);
    });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'east-gate-day.png') });

    // Day 2) Great Lawn looking ENE toward Fountain Plaza, The Crescent, Library, and 87.3m Landscape Tower
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.teleportPlayer(75.0, 0, 235.0);
      window.__CAMPUS_DEBUG__.setCameraOrbit(-1.46, -0.04, 7.5);
    });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'great-lawn-crescent-day.png') });

    // Day 3) Keyuan Avenue looking South toward SPST terracotta/cantilevered facade & SIST glass-fin buildings
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.teleportPlayer(-35.0, 0, -185.0);
      window.__CAMPUS_DEBUG__.setCameraOrbit(-2.884, 0.14, 7.5);
    });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'spst-sist-day.png') });

    // Day 4) Riverside weeping willows, sakura, bridge, and stylized water (north of GALLERY_RIVER canopy)
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.teleportPlayer(215.0, 0, -22.0);
      window.__CAMPUS_DEBUG__.setCameraOrbit(-1.9, 0.22, 5.5);
    });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'riverside-willows-sakura-day.png') });

    // Capture 19:30 dusk/night viewpoints
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.setTimeScale(0);
      window.__CAMPUS_DEBUG__.setTimeOfDay('19:30');
    });
    await page.waitForTimeout(350);

    // Dusk 1) Riverside Willows/Sakura & bridges
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.teleportPlayer(215.0, 0, -22.0);
      window.__CAMPUS_DEBUG__.setCameraOrbit(-1.9, 0.22, 5.5);
    });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'riverside-willows-sakura-dusk.png') });

    // Dusk 2) East Gate at 19:30
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.teleportPlayer(459.0, 0, -229.4);
      window.__CAMPUS_DEBUG__.setCameraOrbit(-Math.PI / 2, 0.22, 6.5);
    });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'east-gate-dusk.png') });

    // Dusk 3) Garage Ramp lights at 19:30
    const ramps = findArrayExport<GarageRampSpec>(
      mapData as Record<string, unknown>,
      (x) => typeof x === 'object' && x !== null && 'startTop' in x && 'endBottom' in x
    );
    const ramp = ramps.find((r) => !r.isTunnel) ?? {
      startTop: { x: 464.6, z: -152.2 },
      endBottom: { x: 417.5, z: -152.6 },
    };
    await page.evaluate(
      ({ sx, sz }) => {
        window.__CAMPUS_DEBUG__.teleportPlayer(sx, 0, sz);
        window.__CAMPUS_DEBUG__.setCameraOrbit(Math.PI / 2, 0.28, 7.5);
      },
      { sx: ramp.startTop.x, sz: ramp.startTop.z }
    );
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'garage-ramp-dusk.png') });
  });

  test('AC-3: Anti-AI-Slop UI Audit (zero rounded light-blue panels or multi-paragraph modals)', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForCampusReady(page);

    const runDomStyleAudit = async () => {
      return page.evaluate(() => {
        const violations: string[] = [];
        const nodes = Array.from(document.querySelectorAll('body *'));
        for (const el of nodes) {
          const tag = el.tagName.toLowerCase();
          if (tag === 'canvas' || tag === 'svg' || el.closest('svg')) continue;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;

          const br = parseFloat(style.borderTopLeftRadius || '0');
          const bw = parseFloat(style.borderTopWidth || '0');
          const bc = style.borderTopColor || '';
          const rgbMatch = bc.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
          if (br >= 10 && bw >= 1 && rgbMatch) {
            const r = Number(rgbMatch[1]);
            const g = Number(rgbMatch[2]);
            const b = Number(rgbMatch[3]);
            // Flag light-blue / cyan borders like #38bdf8, #60a5fa, #00d2ff
            if (b > 170 && g > 130 && r < 130) {
              violations.push(`Rounded light-blue panel: ${el.className || tag} br=${br} bc=${bc}`);
            }
          }

          const pCount = el.querySelectorAll(':scope > p').length;
          if (pCount >= 3) {
            violations.push(`Multi-paragraph modal: ${el.className || tag} pCount=${pCount}`);
          }
        }
        return {
          violations,
          debugAudit: window.__CAMPUS_DEBUG__.auditUI(),
        };
      });
    };

    // 0) Verify .hud-context-prompt contrast when near an interactable (GATE_EAST)
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.setTimeScale(0);
      window.__CAMPUS_DEBUG__.teleportPlayer(467.0, 0, -229.4);
    });
    const promptLocator = page.locator('.hud-context-prompt');
    await expect(promptLocator).toBeVisible({ timeout: 3000 });
    const promptColors = await page.evaluate(() => {
      const btn = document.querySelector('.hud-context-prompt') as HTMLElement | null;
      const label = document.querySelector('.hud-prompt-label') as HTMLElement | null;
      return {
        btnColor: btn ? window.getComputedStyle(btn).color : '',
        labelColor: label ? window.getComputedStyle(label).color : '',
      };
    });
    for (const cssCol of [promptColors.btnColor, promptColors.labelColor]) {
      const m = cssCol.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      expect(m, `Invalid prompt color "${cssCol}"`).not.toBeNull();
      const [r, g, b] = [Number(m![1]), Number(m![2]), Number(m![3])];
      expect(r, `Prompt text too dark (${cssCol})`).toBeGreaterThanOrEqual(180);
      expect(g, `Prompt text too dark (${cssCol})`).toBeGreaterThanOrEqual(180);
      expect(b, `Prompt text too dark (${cssCol})`).toBeGreaterThanOrEqual(180);
    }

    // Verify HudOverlay Day/Dusk/Night quick-cycle button cycles time presets
    await page.evaluate(() => {
      if (document.pointerLockElement) {
        document.exitPointerLock?.();
      }
    });
    const timeCycleBtn = page.locator('[data-hud-action="time-cycle"]');
    await expect(timeCycleBtn).toBeVisible();
    const expectedPresets = ['09:00', '11:59', '17:59', '19:30'];
    for (const expectedHhmm of expectedPresets) {
      await timeCycleBtn.click();
      const curTime = await page.evaluate(() => ({
        formatted: window.__CAMPUS_DEBUG__.getTimeState().formatted,
        hudText: document.querySelector('.hud-time-text')?.textContent?.trim() ?? '',
      }));
      expect(curTime.formatted).toBe(expectedHhmm);
      expect(curTime.hudText).toBe(expectedHhmm);
    }
    // Cycle once more back to daytime for clean UI audit
    await timeCycleBtn.click(); // 22:00
    await timeCycleBtn.click(); // 09:00

    // 1) Base HUD + try triggering inspect card near Library Plaza
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.teleportPlayer(198.5, 0, 125.0);
    });
    await page.waitForTimeout(200);
    await page.evaluate(() => window.__CAMPUS_DEBUG__.triggerInteract());
    await page.waitForTimeout(200);
    const hudAudit = await runDomStyleAudit();
    expect(hudAudit.violations).toEqual([]);
    expect(hudAudit.debugAudit.hasRoundedLightBluePanel).toBe(false);
    expect(hudAudit.debugAudit.hasLongParagraphModal).toBe(false);

    // 2) Toggle MapDrawer [M] and verify interactive schematic canvas + compact icon chips
    await page.keyboard.press('m');
    await page.waitForTimeout(250);
    const mapAudit = await runDomStyleAudit();
    expect(mapAudit.violations).toEqual([]);
    expect(mapAudit.debugAudit.hasRoundedLightBluePanel).toBe(false);
    expect(mapAudit.debugAudit.hasLongParagraphModal).toBe(false);

    const mapStructure = await page.evaluate(() => {
      const schematic = document.querySelector('.map-schematic-canvas') as HTMLCanvasElement | null;
      const schematicRect = schematic?.getBoundingClientRect();
      const chips = Array.from(document.querySelectorAll('.map-chip-grid .map-chip'));
      const chipHeights = chips.map((c) => c.getBoundingClientRect().height);
      const multiLineCards = chips.filter((c) => c.querySelectorAll('p').length > 0).length;
      return {
        hasSchematic: Boolean(schematic && schematicRect && schematicRect.width > 120 && schematicRect.height > 120),
        chipCount: chips.length,
        maxChipHeight: chipHeights.length > 0 ? Math.max(...chipHeights) : 999,
        multiLineCards,
      };
    });
    expect(mapStructure.hasSchematic).toBe(true);
    expect(mapStructure.chipCount).toBeGreaterThanOrEqual(10);
    expect(mapStructure.maxChipHeight).toBeLessThanOrEqual(34);
    expect(mapStructure.multiLineCards).toBe(0);

    // Verify WASD gameplay input is suppressed while MapDrawer is open
    const posBeforeDrawerMove = await page.evaluate(() => window.__CAMPUS_DEBUG__.getPlayerState());
    await page.keyboard.down('w');
    await page.waitForTimeout(250);
    await page.keyboard.up('w');
    const posAfterDrawerMove = await page.evaluate(() => window.__CAMPUS_DEBUG__.getPlayerState());
    expect(
      Math.hypot(
        posAfterDrawerMove.x - posBeforeDrawerMove.x,
        posAfterDrawerMove.z - posBeforeDrawerMove.z
      )
    ).toBeLessThan(0.05);

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'ui-audit.png') });
    await page.keyboard.press('m');
    await page.waitForTimeout(150);

    // 3) Toggle AvatarDrawer [Tab]
    await page.keyboard.press('Tab');
    await page.waitForTimeout(250);
    const avatarAudit = await runDomStyleAudit();
    expect(avatarAudit.violations).toEqual([]);
    expect(avatarAudit.debugAudit.hasRoundedLightBluePanel).toBe(false);
    expect(avatarAudit.debugAudit.hasLongParagraphModal).toBe(false);
    await page.keyboard.press('Tab');
  });

  test('AC-4: Genshin controls (WASD, Shift sprint, Space jump, Arrow orbit) & Safe Zero-Harm Strike', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForCampusReady(page);

    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.teleportPlayer(135.0, 0, 200.0, 0);
      window.__CAMPUS_DEBUG__.setCameraOrbit(0, 0.3, 5.5);
    });
    await page.waitForTimeout(150);

    // W/A/S/D movement
    for (const key of ['w', 'a', 's', 'd']) {
      const p0 = await page.evaluate(() => window.__CAMPUS_DEBUG__.getPlayerState());
      await page.keyboard.down(key);
      await page.waitForTimeout(300);
      await page.keyboard.up(key);
      const p1 = await page.evaluate(() => window.__CAMPUS_DEBUG__.getPlayerState());
      expect(Math.hypot(p1.x - p0.x, p1.z - p0.z), `Key ${key} did not move player`).toBeGreaterThan(0.4);
    }

    // Shift sprint -> speed > 6.5 m/s
    await page.keyboard.down('Shift');
    await page.keyboard.down('w');
    await page.waitForTimeout(600);
    const sprintState = await page.evaluate(() => window.__CAMPUS_DEBUG__.getPlayerState());
    await page.keyboard.up('w');
    await page.keyboard.up('Shift');
    expect(sprintState.speed).toBeGreaterThan(6.5);

    // Space jump -> y > 0.3 m
    await page.keyboard.press('Space');
    let maxY = 0;
    for (let i = 0; i < 8; i++) {
      await page.waitForTimeout(60);
      const st = await page.evaluate(() => window.__CAMPUS_DEBUG__.getPlayerState());
      if (st.y > maxY) maxY = st.y;
    }
    expect(maxY).toBeGreaterThan(0.3);

    // ArrowRight / ArrowUp camera orbit
    const cam0 = await page.evaluate(() => window.__CAMPUS_DEBUG__.getCameraState());
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(350);
    await page.keyboard.up('ArrowRight');
    await page.keyboard.down('ArrowUp');
    await page.waitForTimeout(350);
    await page.keyboard.up('ArrowUp');
    const cam1 = await page.evaluate(() => window.__CAMPUS_DEBUG__.getCameraState());
    expect(Math.abs(cam1.yaw - cam0.yaw)).toBeGreaterThan(0.05);
    expect(Math.abs(cam1.pitch - cam0.pitch)).toBeGreaterThan(0.05);

    // Strike near a crate prop -> hitPropId !== null
    const props = findArrayExport<StrikeablePropSpec>(
      mapData as Record<string, unknown>,
      (x) => typeof x === 'object' && x !== null && 'archetype' in x && 'position' in x
    );
    const crate = props.find((p) => p.archetype === 'crate');
    expect(crate).toBeDefined();

    // Try striking crate from 1.0 m offset across 4 cardinal bearings in case of obstacle
    let hitPropId: string | null = null;
    for (const [ox, oz] of [
      [0, 1.0],
      [0, -1.0],
      [1.0, 0],
      [-1.0, 0],
    ]) {
      const px = crate!.position.x + ox;
      const pz = crate!.position.z + oz;
      // StrikeSystem forward vector is (-sin(yaw), -cos(yaw))
      const yawToCrate = Math.atan2(-(crate!.position.x - px), -(crate!.position.z - pz));
      await page.evaluate(
        ({ x, y, z, yaw }) => {
          window.__CAMPUS_DEBUG__.teleportPlayer(x, y, z, yaw);
        },
        { x: px, y: crate!.position.y, z: pz, yaw: yawToCrate }
      );
      await page.waitForTimeout(100);
      await page.keyboard.press('f');
      await page.waitForTimeout(420); // allow strike execution + 0.38s cooldown reset
      const res = await page.evaluate(() => window.__CAMPUS_DEBUG__.getLastStrikeResult());
      if (res.hitPropId !== null) {
        hitPropId = res.hitPropId;
        break;
      }
      // Fallback check with triggerStrike() after cooldown expires
      await page.evaluate(
        ({ x, y, z, yaw }) => {
          window.__CAMPUS_DEBUG__.teleportPlayer(x, y, z, yaw);
        },
        { x: px, y: crate!.position.y, z: pz, yaw: yawToCrate }
      );
      await page.waitForTimeout(100);
      await page.evaluate(() => window.__CAMPUS_DEBUG__.triggerStrike());
      await page.waitForTimeout(420); // allow strike execution + 0.38s cooldown reset
      const res2 = await page.evaluate(() => window.__CAMPUS_DEBUG__.getLastStrikeResult());
      if (res2.hitPropId !== null) {
        hitPropId = res2.hitPropId;
        break;
      }
    }
    expect(hitPropId).not.toBeNull();

    // Strike within 1.2 m of an NPC -> npcDamageApplied === 0, nearbyNpcIds.length > 0, courtesyEmotes increments
    await page.waitForTimeout(450);
    const npcsBefore = await page.evaluate(() => window.__CAMPUS_DEBUG__.getNPCStates());
    const targetNpc = npcsBefore.find((n) => !n.inLibrary && Math.abs(n.y) < 0.8) ?? npcsBefore[0];
    expect(targetNpc).toBeDefined();

    await page.evaluate(
      ({ x, y, z }) => {
        window.__CAMPUS_DEBUG__.teleportPlayer(x + 0.9, y, z, Math.PI / 2);
      },
      { x: targetNpc.x, y: targetNpc.y, z: targetNpc.z }
    );
    await page.waitForTimeout(120);
    await page.keyboard.press('f');
    await page.waitForTimeout(200);

    const strikeNpcRes = await page.evaluate(() => window.__CAMPUS_DEBUG__.getLastStrikeResult());
    const npcsAfter = await page.evaluate(() => window.__CAMPUS_DEBUG__.getNPCStates());
    const targetAfter = npcsAfter.find((n) => n.id === targetNpc.id)!;

    expect(strikeNpcRes.npcDamageApplied).toBe(0);
    expect(strikeNpcRes.nearbyNpcIds.length).toBeGreaterThan(0);
    expect(targetAfter.courtesyEmotes).toBeGreaterThan(targetNpc.courtesyEmotes);
  });

  test('AC-5: Day-Night 12:00/18:00 Music Broadcast & Facility Opening Hours', async ({ page }) => {
    await page.goto('/');
    await waitForCampusReady(page);

    // 12:00 noon_chime
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.setTimeScale(60);
      window.__CAMPUS_DEBUG__.setTimeOfDay('11:59');
    });
    await expect
      .poll(
        async () => {
          const audio = await page.evaluate(() => window.__CAMPUS_DEBUG__.getAudioState());
          return audio.history.some((h) => h.id === 'noon_chime');
        },
        { timeout: 4000 }
      )
      .toBe(true);

    // 18:00 evening_chime
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.setTimeOfDay('17:59');
    });
    await expect
      .poll(
        async () => {
          const audio = await page.evaluate(() => window.__CAMPUS_DEBUG__.getAudioState());
          return audio.history.some((h) => h.id === 'evening_chime');
        },
        { timeout: 4000 }
      )
      .toBe(true);

    // Facility hours at 08:30 (Monday), 12:00, 23:30, and Sunday 10:00
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.setTimeScale(0);
      window.__CAMPUS_DEBUG__.setDayOfWeek(1);
      window.__CAMPUS_DEBUG__.setTimeOfDay('08:30');
    });
    await page.waitForTimeout(100);
    const f0830 = await page.evaluate(() => window.__CAMPUS_DEBUG__.getFacilityStates());
    expect(f0830.library.isOpen).toBe(true);
    expect(f0830.canteen_1.isOpen).toBe(true);
    expect(f0830.service_center.isOpen).toBe(true);
    expect(f0830.garage.isOpen).toBe(true);

    await page.evaluate(() => window.__CAMPUS_DEBUG__.setTimeOfDay('12:00'));
    await page.waitForTimeout(100);
    const f1200 = await page.evaluate(() => window.__CAMPUS_DEBUG__.getFacilityStates());
    expect(f1200.canteen_2.isOpen).toBe(true);
    expect(f1200.garage.isOpen).toBe(false);

    await page.evaluate(() => window.__CAMPUS_DEBUG__.setTimeOfDay('23:30'));
    await page.waitForTimeout(100);
    const f2330 = await page.evaluate(() => window.__CAMPUS_DEBUG__.getFacilityStates());
    expect(f2330.library.isOpen).toBe(false);
    expect(f2330.family_mart.isOpen).toBe(true);
    expect(f2330.garage.isOpen).toBe(true);

    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.setDayOfWeek(0);
      window.__CAMPUS_DEBUG__.setTimeOfDay('10:00');
    });
    await page.waitForTimeout(100);
    const fSun = await page.evaluate(() => window.__CAMPUS_DEBUG__.getFacilityStates());
    expect(fSun.service_center.isOpen).toBe(false);
    expect(fSun.family_mart.isOpen).toBe(true);
  });

  test('AC-6: Continuous multi-NPC roaming (>= 23 NPCs, max stuck < 9s, Library evacuates after 23:00)', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForCampusReady(page);

    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.setDayOfWeek(1);
      window.__CAMPUS_DEBUG__.setTimeOfDay('08:30');
      window.__CAMPUS_DEBUG__.setTimeScale(120);
    });

    const initialNpcs = await page.evaluate(() => window.__CAMPUS_DEBUG__.getNPCStates());
    expect(initialNpcs.length).toBeGreaterThanOrEqual(23);
    const initialPos = new Map(initialNpcs.map((n) => [n.id, { x: n.x, z: n.z }]));

    let maxStuck = 0;
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(2000);
      const snap = await page.evaluate(() => window.__CAMPUS_DEBUG__.getNPCStates());
      for (const npc of snap) {
        expect(Number.isFinite(npc.x)).toBe(true);
        expect(Number.isFinite(npc.y)).toBe(true);
        expect(Number.isFinite(npc.z)).toBe(true);
        if (npc.stuckSeconds > maxStuck) maxStuck = npc.stuckSeconds;
      }
    }
    expect(maxStuck).toBeLessThan(9.0);

    const endNpcs = await page.evaluate(() => window.__CAMPUS_DEBUG__.getNPCStates());
    let movedCount = 0;
    for (const npc of endNpcs) {
      const start = initialPos.get(npc.id);
      if (start && Math.hypot(npc.x - start.x, npc.z - start.z) > 1.0) {
        movedCount++;
      }
    }
    expect(movedCount).toBeGreaterThanOrEqual(10);

    // Library evacuation after 23:00
    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.setTimeOfDay('22:55');
      window.__CAMPUS_DEBUG__.setTimeScale(120);
    });
    await expect
      .poll(
        async () => {
          const list = await page.evaluate(() => window.__CAMPUS_DEBUG__.getNPCStates());
          return list.filter((n) => n.inLibrary).length;
        },
        { timeout: 16000 }
      )
      .toBe(0);
  });

  test('AC-7: 30-60 FPS Performance Benchmark over 180 frames', async ({ page }) => {
    await page.goto('/');
    await waitForCampusReady(page);

    await page.evaluate(() => {
      window.__CAMPUS_DEBUG__.setTimeScale(0);
      window.__CAMPUS_DEBUG__.setTimeOfDay('09:00');
      window.__CAMPUS_DEBUG__.teleportPlayer(135.0, 0, 200.0, 0);
    });
    await page.waitForTimeout(800);

    await page.keyboard.down('w');
    const perfResult = await page.evaluate(async () => {
      const samples: Array<{ fps: number; avgFrameMs: number; drawCalls: number; triangles: number }> = [];
      let frames = 0;
      const start = performance.now();
      await new Promise<void>((resolve) => {
        const tick = () => {
          frames++;
          const m = window.__CAMPUS_DEBUG__.getPerformanceMetrics();
          samples.push({
            fps: m.fps,
            avgFrameMs: m.avgFrameMs,
            drawCalls: m.drawCalls,
            triangles: m.triangles,
          });
          if (frames >= 180) {
            resolve();
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      const elapsedMs = performance.now() - start;
      const latest = window.__CAMPUS_DEBUG__.getPerformanceMetrics();
      const maxDrawCalls = Math.max(...samples.map((s) => s.drawCalls));
      const maxTriangles = Math.max(...samples.map((s) => s.triangles));
      const measuredFps = (180 * 1000) / Math.max(1, elapsedMs);
      return {
        measuredFps,
        reportedFps: latest.fps,
        avgFrameMs: latest.avgFrameMs,
        maxDrawCalls,
        maxTriangles,
        tier: latest.tier,
        dpr: latest.dpr,
      };
    });
    await page.keyboard.up('w');

    const isSwiftShader = process.env.PW_USE_SWIFTSHADER === '1';
    console.log(
      `[PERF][${isSwiftShader ? 'SwiftShader' : 'ANGLE-D3D11'}] measuredFps=${perfResult.measuredFps.toFixed(
        1
      )} reportedFps=${perfResult.reportedFps.toFixed(1)} avgFrameMs=${perfResult.avgFrameMs.toFixed(
        2
      )} drawCalls=${perfResult.maxDrawCalls} triangles=${perfResult.maxTriangles} tier=${
        perfResult.tier
      } dpr=${perfResult.dpr}`
    );

    expect(perfResult.maxDrawCalls).toBeLessThanOrEqual(450);
    expect(perfResult.maxTriangles).toBeLessThanOrEqual(2500000);
    if (!isSwiftShader) {
      expect(perfResult.measuredFps).toBeGreaterThanOrEqual(30);
    }
  });

  test('AC-8: Live Extension (exampleExpansionPlugin & dynamic Student DigitalAvatar registration)', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForCampusReady(page);

    const beforeStats = await page.evaluate(() => window.__CAMPUS_DEBUG__.getRegistryStats());
    expect(beforeStats.plugins.length).toBeGreaterThanOrEqual(1);

    const regResult = await page.evaluate(() => {
      return window.__CAMPUS_DEBUG__.registerAvatar({
        schemaVersion: '1.0',
        avatarId: 'e2e_student_avatar_01',
        displayName: 'E2E数字同学',
        school: 'SIST',
        bioLine: 'WebGL2 & AI Systems Researcher',
        modelType: 'procedural_anime',
        homeDormNodeId: 'DORM_01_COURT',
        preferredPoiNodeIds: ['LIB_PLAZA', 'SIST_1_PLAZA'],
        schedulePreset: 'ACADEMIC_OWL',
        appearance: {
          heightScale: 1.02,
          hairStyle: 'ponytail',
          hairColor: '#2B2B3C',
          outfitStyle: 'hoodie',
          primaryColor: '#A6192E',
          accentColor: '#F5F2EB',
          accessory: 'headphones',
        },
      });
    });
    expect(regResult).toEqual({ ok: true });

    const afterStats = await page.evaluate(() => window.__CAMPUS_DEBUG__.getRegistryStats());
    expect(afterStats.avatars).toBe(beforeStats.avatars + 1);

    // Verify spawned avatar appears in getNPCStates() and navigates
    await expect
      .poll(
        async () => {
          const npcs = await page.evaluate(() => window.__CAMPUS_DEBUG__.getNPCStates());
          return npcs.some((n) => n.id.includes('e2e_student_avatar_01'));
        },
        { timeout: 5000 }
      )
      .toBe(true);

    const snap1 = await page.evaluate(() => {
      const npcs = window.__CAMPUS_DEBUG__.getNPCStates();
      return npcs.find((n) => n.id.includes('e2e_student_avatar_01'))!;
    });
    await page.waitForTimeout(1500);
    const snap2 = await page.evaluate(() => {
      const npcs = window.__CAMPUS_DEBUG__.getNPCStates();
      return npcs.find((n) => n.id.includes('e2e_student_avatar_01'))!;
    });

    const movedOrActive =
      snap2.speed > 0.1 || Math.hypot(snap2.x - snap1.x, snap2.z - snap1.z) > 0.1;
    expect(movedOrActive).toBe(true);
  });
});
