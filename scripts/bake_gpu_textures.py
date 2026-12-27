"""
GPU-Accelerated 2K (2048x2048) Photo-Natural Architectural PBR Texture & HBAO Baker
Runs on NVIDIA GeForce RTX 5060 Laptop GPU (PyTorch CUDA) to synthesize physically scaled
Moore Ruble Yudell (ShanghaiTech Zhangjiang Campus) material maps (10 sets x 3 maps = 30 WebP):
  - <kind>_albedo.webp    (sRGB, subtle HBAO cavity-shaded true-scale architectural albedo)
  - <kind>_normal.webp    (Linear tangent-space OpenGL normal map via multi-scale Scharr gradient)
  - <kind>_roughness.webp (Linear micro-surface roughness map)
"""
import math
import pathlib
import time
import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

OUT_DIR = pathlib.Path(r"C:\Users\Lenovo\.gemini\antigravity\scratch\shanghaitech_campus_3d\public\textures")
OUT_DIR.mkdir(parents=True, exist_ok=True)
PREVIEW_PATH = pathlib.Path(r"C:\Users\Lenovo\.gemini\antigravity\brain\c166d0ad-ea3c-4f8d-bffb-3b448e4ad2ad\gpu_pbr_preview.png")

DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")
RES = 2048


def tileable_fft_fbm(
    res: int,
    min_freq: int,
    max_freq: int,
    power: float,
    seed: int,
    aniso_x: float = 1.0,
    aniso_y: float = 1.0,
) -> torch.Tensor:
    """Generates 100% seamlessly tileable 2D spectral fBm noise on GPU via 2D IFFT."""
    g = torch.Generator(device=DEVICE)
    g.manual_seed(seed)
    real = torch.randn((res, res), generator=g, device=DEVICE, dtype=torch.float32)
    imag = torch.randn((res, res), generator=g, device=DEVICE, dtype=torch.float32)
    spec = torch.complex(real, imag)

    fy = torch.fft.fftfreq(res, device=DEVICE) * res
    fx = torch.fft.fftfreq(res, device=DEVICE) * res
    ky, kx = torch.meshgrid(fy, fx, indexing="ij")
    k = torch.sqrt((kx / aniso_x) ** 2 + (ky / aniso_y) ** 2)

    mask = (k >= min_freq) & (k <= max_freq)
    amp = torch.where(mask, 1.0 / torch.clamp(k, min=1.0).pow(power), torch.zeros_like(k))
    field = torch.fft.ifft2(spec * amp).real
    field = (field - field.mean()) / torch.clamp(field.std(), min=1e-6)
    return torch.sigmoid(field * 0.85)


def cell_hash(ix: torch.Tensor, iy: torch.Tensor, period_x: int, period_y: int, seed: int) -> torch.Tensor:
    x = torch.remainder(ix, period_x).to(torch.int64)
    y = torch.remainder(iy, period_y).to(torch.int64)
    h = (x * 374761393 + y * 668265263 + seed * 1442695041) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    h = (h ^ (h >> 16)) & 0xFFFFFFFF
    return h.to(torch.float32) / 4294967295.0


def voronoi_crystals(u: torch.Tensor, v: torch.Tensor, cells: int, seed: int) -> tuple[torch.Tensor, torch.Tensor]:
    """Tileable GPU cellular Voronoi crystal ID & facet edge distance."""
    gx = u * cells
    gy = v * cells
    ix = torch.floor(gx).to(torch.int64)
    iy = torch.floor(gy).to(torch.int64)
    fx = gx - ix.to(torch.float32)
    fy = gy - iy.to(torch.float32)

    min_d1 = torch.full_like(u, 10.0)
    min_d2 = torch.full_like(u, 10.0)
    best_id = torch.zeros_like(u)

    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            cx = ix + dx
            cy = iy + dy
            jx = cell_hash(cx, cy, cells, cells, seed)
            jy = cell_hash(cx, cy, cells, cells, seed + 193)
            cid = cell_hash(cx, cy, cells, cells, seed + 733)
            px = dx + jx - fx
            py = dy + jy - fy
            d = torch.sqrt(px * px + py * py)
            better = d < min_d1
            min_d2 = torch.where(better, min_d1, torch.minimum(min_d2, d))
            min_d1 = torch.where(better, d, min_d1)
            best_id = torch.where(better, cid, best_id)

    edge = torch.clamp((min_d2 - min_d1) * 2.5, 0.0, 1.0)
    return best_id, edge


def compute_normal_and_hbao(
    height: torch.Tensor, normal_strength: float, ao_strength: float = 0.24
) -> tuple[torch.Tensor, torch.Tensor]:
    """Computes crisp periodic Scharr normal map and refined Horizon-Based Ambient Occlusion on GPU."""
    h4 = height.unsqueeze(0).unsqueeze(0)
    hp = F.pad(h4, (1, 1, 1, 1), mode="circular")

    scharr_x = torch.tensor([[[-3.0, 0.0, 3.0], [-10.0, 0.0, 10.0], [-3.0, 0.0, 3.0]]], device=DEVICE).unsqueeze(0) / 32.0
    scharr_y = torch.tensor([[[-3.0, -10.0, -3.0], [0.0, 0.0, 0.0], [3.0, 10.0, 3.0]]], device=DEVICE).unsqueeze(0) / 32.0

    dx = F.conv2d(hp, scharr_x).squeeze() * normal_strength
    dy = F.conv2d(hp, scharr_y).squeeze() * normal_strength

    nx = -dx
    ny = -dy
    nz = torch.ones_like(nx)
    norm = torch.sqrt(nx * nx + ny * ny + nz * nz)
    nx, ny, nz = nx / norm, ny / norm, nz / norm

    normal_rgb = torch.stack([nx * 0.5 + 0.5, ny * 0.5 + 0.5, nz * 0.5 + 0.5], dim=-1)

    occ = torch.zeros_like(height)
    dirs = [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, 1), (1, -1), (-1, -1)]
    radii = [2, 4, 8]
    for r in radii:
        for sx, sy in dirs:
            shifted = torch.roll(height, shifts=(sy * r, sx * r), dims=(0, 1))
            diff = torch.clamp(shifted - height, min=0.0)
            dist = math.hypot(sx * r, sy * r) / 12.0
            occ += torch.atan(diff * 2.4 / max(dist, 0.25))
    occ = occ / (len(dirs) * len(radii))
    ao = torch.clamp(1.0 - occ * ao_strength * 1.8, 0.62, 1.0)
    return normal_rgb, ao


PREVIEW_TILES: list[tuple[str, np.ndarray, np.ndarray]] = []


def save_pbr_set(
    name: str,
    rgb: torch.Tensor,
    height: torch.Tensor,
    rough: torch.Tensor,
    normal_strength: float,
    ao_strength: float = 0.22,
):
    normal_rgb, ao = compute_normal_and_hbao(height, normal_strength, ao_strength)
    shaded_rgb = torch.clamp(rgb * ao.unsqueeze(-1), 0.0, 1.0)

    alb_np = (shaded_rgb.cpu().numpy() * 255.0).clip(0, 255).astype(np.uint8)
    nrm_np = (normal_rgb.cpu().numpy() * 255.0).clip(0, 255).astype(np.uint8)
    rgh_np = (torch.clamp(rough, 0.04, 1.0).cpu().numpy() * 255.0).clip(0, 255).astype(np.uint8)
    rgh_rgb = np.stack([rgh_np, rgh_np, rgh_np], axis=-1)

    Image.fromarray(alb_np, mode="RGB").save(OUT_DIR / f"{name}_albedo.webp", "WEBP", quality=93, method=4)
    Image.fromarray(nrm_np, mode="RGB").save(OUT_DIR / f"{name}_normal.webp", "WEBP", quality=93, method=4)
    Image.fromarray(rgh_rgb, mode="RGB").save(OUT_DIR / f"{name}_roughness.webp", "WEBP", quality=90, method=4)

    PREVIEW_TILES.append((name, alb_np, nrm_np))


def main():
    t0 = time.time()
    print(f"Baking 10x 2048x2048 PBR sets on {DEVICE} ({torch.cuda.get_device_name(0) if DEVICE.type == 'cuda' else 'CPU'})...")

    ys = (torch.arange(RES, device=DEVICE, dtype=torch.float32) + 0.5) / RES
    xs = (torch.arange(RES, device=DEVICE, dtype=torch.float32) + 0.5) / RES
    v, u = torch.meshgrid(ys, xs, indexing="ij")

    # 1. MRY Slim Kilned Burgundy-Terracotta Clay Brick (2.2m x 2.2m -> 9 cols x 36 slim architectural courses)
    cols, rows = 9, 36
    rf = v * rows
    ri = torch.floor(rf)
    cf = u * cols + torch.remainder(ri, 2.0) * 0.5 + torch.remainder(ri, 3.0) * 0.12
    ci = torch.floor(cf)
    fx = cf - ci
    fy = rf - ri

    b_seed = cell_hash(ci.to(torch.int64), ri.to(torch.int64), cols * 6, rows, 101)
    b_kiln = cell_hash(ci.to(torch.int64), ri.to(torch.int64), cols * 6, rows, 313)
    n_macro = tileable_fft_fbm(RES, 2, 18, 1.35, 11)
    n_clay = tileable_fft_fbm(RES, 18, 260, 1.0, 17, aniso_x=2.2, aniso_y=0.75)
    n_micro = tileable_fft_fbm(RES, 110, 760, 0.82, 23)

    mort_w = 0.028 + (n_clay - 0.5) * 0.006
    mort_h = 0.095 + (n_clay - 0.5) * 0.014
    dx_edge = torch.minimum(fx, 1.0 - fx)
    dy_edge = torch.minimum(fy, 1.0 - fy)
    brick_mask = torch.clamp((dx_edge - mort_w) / 0.018, 0.0, 1.0) * torch.clamp((dy_edge - mort_h) / 0.045, 0.0, 1.0)

    is_clinker = (b_kiln > 0.89).to(torch.float32)
    is_warm = (b_kiln < 0.16).to(torch.float32)
    base_r = 0.615 + (b_seed - 0.5) * 0.115 + (n_clay - 0.5) * 0.06 - is_clinker * 0.15 + is_warm * 0.065 + (n_macro - 0.5) * 0.035
    base_g = 0.210 + (b_seed - 0.5) * 0.055 + (n_clay - 0.5) * 0.035 - is_clinker * 0.06 + is_warm * 0.035
    base_b = 0.182 + (b_seed - 0.5) * 0.040 + (n_clay - 0.5) * 0.030 - is_clinker * 0.045
    edge_fire = 0.945 + 0.075 * torch.sin(fx * math.pi) * torch.sin(fy * math.pi)
    brick_rgb = torch.stack([base_r * edge_fire, base_g * edge_fire, base_b * edge_fire], dim=-1)

    # Warm buff-sand lime mortar (realistic recessed architectural mortar, not dark black)
    mort_tone = 0.66 + (n_micro - 0.5) * 0.10 + (n_macro - 0.5) * 0.05
    mortar_rgb = torch.stack([mort_tone * 1.02, mort_tone * 0.97, mort_tone * 0.90], dim=-1)

    rgb = mortar_rgb * (1.0 - brick_mask.unsqueeze(-1)) + brick_rgb * brick_mask.unsqueeze(-1)
    height = 0.20 + n_micro * 0.07 + brick_mask * (0.62 + (b_seed - 0.5) * 0.06 + n_clay * 0.09 + n_micro * 0.05)
    rough = (0.92 - brick_mask * 0.20) + (0.5 - n_clay) * 0.09 - is_clinker * 0.07
    save_pbr_set("brick", rgb, height, rough, normal_strength=7.2, ao_strength=0.28)

    # 2. Honed Portuguese Cream-Beige Limestone / Travertine Ashlar (3.2m x 3.2m -> 4x8 fine hairline joints)
    scols, srows = 4, 8
    srf = v * srows
    sri = torch.floor(srf)
    scf = u * scols + torch.remainder(sri, 2.0) * 0.5
    sci = torch.floor(scf)
    sfx = scf - sci
    sfy = srf - sri
    p_seed = cell_hash(sci.to(torch.int64), sri.to(torch.int64), scols * 2, srows, 409)

    strata = tileable_fft_fbm(RES, 3, 52, 1.25, 41, aniso_x=3.4, aniso_y=0.52)
    pores = tileable_fft_fbm(RES, 75, 580, 0.88, 47, aniso_x=2.4, aniso_y=0.68)
    vein = tileable_fft_fbm(RES, 8, 96, 1.3, 53, aniso_x=2.8, aniso_y=0.62)

    j_x = torch.minimum(sfx, 1.0 - sfx)
    j_y = torch.minimum(sfy, 1.0 - sfy)
    # Ultra-fine 3mm architectural hairline joint (no dark cartoon boxes!)
    panel_mask = torch.clamp((j_x - 0.0025) / 0.0045, 0.0, 1.0) * torch.clamp((j_y - 0.005) / 0.008, 0.0, 1.0)

    pore_pit = torch.clamp((0.24 - pores) * 3.2, 0.0, 1.0)
    st_base = 0.875 + (p_seed - 0.5) * 0.036 + (strata - 0.5) * 0.055 + (vein - 0.5) * 0.030 - pore_pit * 0.075
    stone_rgb = torch.stack([st_base * 1.018, st_base * 0.978, st_base * 0.908], dim=-1)
    joint_rgb = torch.tensor([0.71, 0.68, 0.63], device=DEVICE).view(1, 1, 3)

    rgb_s = joint_rgb * (1.0 - panel_mask.unsqueeze(-1)) + stone_rgb * panel_mask.unsqueeze(-1)
    h_s = 0.30 + panel_mask * (0.58 + strata * 0.07 - pore_pit * 0.14 + (p_seed - 0.5) * 0.025)
    r_s = 0.88 * (1.0 - panel_mask) + panel_mask * (0.50 + (1.0 - strata) * 0.14 + pore_pit * 0.20)
    save_pbr_set("stone", rgb_s, h_s, r_s, normal_strength=4.8, ao_strength=0.18)

    # 3. Architectural Sandblasted Warm-Ivory GRC Cladding (3.6m x 3.6m -> clean hairline architectural seams)
    gcols, grows = 3, 6
    grf = v * grows
    gri = torch.floor(grf)
    gcf = u * gcols
    gci = torch.floor(gcf)
    gfx = gcf - gci
    gfy = grf - gri
    gp_seed = cell_hash(gci.to(torch.int64), gri.to(torch.int64), gcols, grows, 521)
    grc_cast = tileable_fft_fbm(RES, 3, 72, 1.22, 61)
    grc_fine = tileable_fft_fbm(RES, 95, 720, 0.88, 67)

    gj_x = torch.minimum(gfx, 1.0 - gfx)
    gj_y = torch.minimum(gfy, 1.0 - gfy)
    g_mask = torch.clamp((gj_x - 0.0022) / 0.004, 0.0, 1.0) * torch.clamp((gj_y - 0.004) / 0.007, 0.0, 1.0)

    grc_val = 0.915 + (gp_seed - 0.5) * 0.024 + (grc_cast - 0.5) * 0.032 + (grc_fine - 0.5) * 0.024
    grc_rgb = torch.stack([grc_val * 1.008, grc_val * 0.992, grc_val * 0.958], dim=-1)
    gjoint_rgb = torch.tensor([0.76, 0.745, 0.715], device=DEVICE).view(1, 1, 3)
    rgb_g = gjoint_rgb * (1.0 - g_mask.unsqueeze(-1)) + grc_rgb * g_mask.unsqueeze(-1)
    h_g = 0.34 + g_mask * (0.56 + grc_cast * 0.05 + grc_fine * 0.04)
    r_g = 0.84 * (1.0 - g_mask) + g_mask * (0.45 + (1.0 - grc_cast) * 0.12)
    save_pbr_set("libraryGrc", rgb_g, h_g, r_g, normal_strength=4.0, ao_strength=0.16)

    # 4. Fine-Grained Bush-Hammered Zhangjiang Sesame Granite Pavers (2.2m x 2.2m -> 4x8 55x27.5cm slabs, hairline seams!)
    pcols, prows = 4, 8
    prf = v * prows
    pri = torch.floor(prf)
    pcf = u * pcols + torch.remainder(pri, 2.0) * 0.5
    pci = torch.floor(pcf)
    pfx = pcf - pci
    pfy = prf - pri
    paver_id = cell_hash(pci.to(torch.int64), pri.to(torch.int64), pcols * 2, prows, 811)

    # High-frequency realistic 2-3mm mineral crystal grain (640 cells instead of giant 180 polka-dots!)
    cryst_id, cryst_edge = voronoi_crystals(u, v, 640, 829)
    gran_macro = tileable_fft_fbm(RES, 2, 28, 1.3, 83)
    gran_micro = tileable_fft_fbm(RES, 160, 880, 0.78, 89)

    pj_x = torch.minimum(pfx, 1.0 - pfx)
    pj_y = torch.minimum(pfy, 1.0 - pfy)
    paver_mask = torch.clamp((pj_x - 0.003) / 0.005, 0.0, 1.0) * torch.clamp((pj_y - 0.006) / 0.009, 0.0, 1.0)

    is_mica = (cryst_id < 0.14).to(torch.float32)
    is_quartz = (cryst_id > 0.78).to(torch.float32)
    # Every 8th row subtle warm-charcoal basalt accent band for authentic MRY landscape rhythm
    is_accent_row = (torch.remainder(pri, 8.0) < 0.5).to(torch.float32)
    g_base = (
        0.795
        + (paver_id - 0.5) * 0.042
        + (gran_macro - 0.5) * 0.038
        + is_quartz * 0.052
        - is_mica * 0.115
        + (gran_micro - 0.5) * 0.038
        - is_accent_row * 0.115
    )
    paver_rgb = torch.stack([g_base * 1.008, g_base * 0.988, g_base * 0.948], dim=-1)
    seam_rgb = torch.tensor([0.65, 0.635, 0.605], device=DEVICE).view(1, 1, 3)

    rgb_p = seam_rgb * (1.0 - paver_mask.unsqueeze(-1)) + paver_rgb * paver_mask.unsqueeze(-1)
    h_p = 0.34 + paver_mask * (0.52 + cryst_edge * 0.045 + gran_micro * 0.075 + (paver_id - 0.5) * 0.022)
    r_p = 0.86 * (1.0 - paver_mask) + paver_mask * (0.50 + is_mica * 0.12 - is_quartz * 0.16 + (0.5 - gran_micro) * 0.10)
    save_pbr_set("plazaGranite", rgb_p, h_p, r_p, normal_strength=4.8, ao_strength=0.18)

    # 5. Architectural Acoustic Burma-Teak / Bamboo Linear Soffit Slats (1.8m x 1.8m -> 22 fine slats)
    slats = 22
    wf = v * slats
    wi = torch.floor(wf)
    wfy = wf - wi
    w_id = cell_hash(torch.zeros_like(wi, dtype=torch.int64), wi.to(torch.int64), 1, slats, 907)
    wood_fiber = tileable_fft_fbm(RES, 8, 220, 1.02, 97, aniso_x=7.5, aniso_y=0.32)
    wood_ring = tileable_fft_fbm(RES, 3, 32, 1.32, 103, aniso_x=4.5, aniso_y=0.55)

    wj = torch.minimum(wfy, 1.0 - wfy)
    slat_mask = torch.clamp((wj - 0.024) / 0.022, 0.0, 1.0)
    grain_wave = 0.5 + 0.5 * torch.sin((wood_ring * 4.2 + v * 6.0) * math.pi)
    wr = 0.735 + (w_id - 0.5) * 0.065 + (wood_fiber - 0.5) * 0.065 + (grain_wave - 0.5) * 0.045
    wg = 0.535 + (w_id - 0.5) * 0.052 + (wood_fiber - 0.5) * 0.048 + (grain_wave - 0.5) * 0.035
    wb = 0.325 + (w_id - 0.5) * 0.038 + (wood_fiber - 0.5) * 0.032
    plank_rgb = torch.stack([wr, wg, wb], dim=-1)
    groove_rgb = torch.tensor([0.38, 0.27, 0.17], device=DEVICE).view(1, 1, 3)

    rgb_w = groove_rgb * (1.0 - slat_mask.unsqueeze(-1)) + plank_rgb * slat_mask.unsqueeze(-1)
    h_w = 0.22 + slat_mask * (0.64 + wood_fiber * 0.07 + grain_wave * 0.04)
    r_w = 0.88 * (1.0 - slat_mask) + slat_mask * (0.38 + (1.0 - wood_fiber) * 0.15)
    save_pbr_set("bamboo", rgb_w, h_w, r_w, normal_strength=5.2, ao_strength=0.24)

    # 6. Rolled Macadam Campus Asphalt (3.8m x 3.8m)
    agg_id, agg_edge = voronoi_crystals(u, v, 520, 613)
    asp_macro = tileable_fft_fbm(RES, 2, 20, 1.38, 617)
    asp_fine = tileable_fft_fbm(RES, 120, 860, 0.75, 631)
    puddle = torch.clamp((asp_macro - 0.62) * 3.6, 0.0, 1.0)
    pebble = (agg_id - 0.5) * 0.095 + (asp_fine - 0.5) * 0.085
    ab = (0.195 + pebble) * (1.0 - puddle * 0.25)
    rgb_a = torch.stack([ab * 0.97, ab * 1.00, ab * 1.06], dim=-1)
    h_a = (0.44 + agg_edge * 0.16 + asp_fine * 0.24) * (1.0 - puddle * 0.72) + puddle * 0.35
    r_a = (0.82 + (0.5 - asp_fine) * 0.12) * (1.0 - puddle) + puddle * 0.12
    save_pbr_set("asphalt", rgb_a, h_a, r_a, normal_strength=5.4, ao_strength=0.22)

    # 7. Rich Botanical Campus Emerald Lawn & Clover Turf (4.8m x 4.8m - deep organic green, zero neon plastic)
    turf_macro = tileable_fft_fbm(RES, 2, 18, 1.35, 701)
    turf_clump = tileable_fft_fbm(RES, 14, 96, 1.12, 719)
    turf_blades = tileable_fft_fbm(RES, 85, 780, 0.82, 709, aniso_x=0.72, aniso_y=1.65)
    clover_id, _ = voronoi_crystals(u, v, 240, 733)
    clover = (clover_id > 0.78).to(torch.float32) * turf_clump
    soil_peek = torch.clamp((0.26 - turf_blades) * 2.4, 0.0, 1.0)

    tr = 0.225 + (turf_macro - 0.5) * 0.048 + (turf_blades - 0.5) * 0.068 + soil_peek * 0.055 - clover * 0.025
    tg = 0.485 + (turf_macro - 0.5) * 0.072 + (turf_blades - 0.5) * 0.095 + (turf_clump - 0.5) * 0.052 + clover * 0.035 - soil_peek * 0.045
    tb = 0.155 + (turf_blades - 0.5) * 0.042 + clover * 0.022
    rgb_t = torch.stack([tr, tg, tb], dim=-1)
    h_t = 0.30 + turf_blades * 0.46 + turf_clump * 0.22 - soil_peek * 0.14
    r_t = 0.84 - turf_blades * 0.16 + soil_peek * 0.08
    save_pbr_set("turf", rgb_t, h_t, r_t, normal_strength=5.2, ao_strength=0.25)

    # 8. Olympic Terracotta-Red EPDM Running Track (2.0m x 2.0m)
    epdm_id, epdm_edge = voronoi_crystals(u, v, 480, 953)
    epdm_fine = tileable_fft_fbm(RES, 160, 900, 0.75, 967)
    er = 0.695 + (epdm_id - 0.5) * 0.075 + (epdm_fine - 0.5) * 0.055
    eg = 0.232 + (epdm_id - 0.5) * 0.038 + (epdm_fine - 0.5) * 0.030
    eb = 0.185 + (epdm_id - 0.5) * 0.032 + (epdm_fine - 0.5) * 0.026
    rgb_e = torch.stack([er, eg, eb], dim=-1)
    h_e = 0.42 + epdm_edge * 0.20 + epdm_fine * 0.28
    r_e = 0.72 + (0.5 - epdm_fine) * 0.14
    save_pbr_set("track", rgb_e, h_e, r_e, normal_strength=5.2, ao_strength=0.22)

    # 9. Deeply Fissured Camphor & Willow Tree Bark with Mossy Root Crevices
    bark_ridge = tileable_fft_fbm(RES, 5, 64, 1.18, 1103, aniso_x=0.38, aniso_y=3.8)
    bark_crack = tileable_fft_fbm(RES, 24, 240, 0.96, 1117, aniso_x=0.52, aniso_y=2.9)
    bark_micro = tileable_fft_fbm(RES, 110, 760, 0.82, 1129)
    furrow = torch.pow(bark_ridge * 0.72 + bark_crack * 0.28, 1.35)
    moss = torch.clamp((0.36 - bark_ridge) * 2.4, 0.0, 1.0) * torch.clamp((bark_micro - 0.42) * 2.2, 0.0, 1.0)

    bkr = 0.265 + furrow * 0.235 + (bark_micro - 0.5) * 0.055 - moss * 0.075
    bkg = 0.215 + furrow * 0.190 + (bark_micro - 0.5) * 0.045 + moss * 0.065
    bkb = 0.180 + furrow * 0.150 + (bark_micro - 0.5) * 0.038 - moss * 0.055
    rgb_bk = torch.stack([bkr, bkg, bkb], dim=-1)
    h_bk = 0.14 + furrow * 0.72 + bark_micro * 0.14
    r_bk = 0.94 - furrow * 0.16
    save_pbr_set("bark", rgb_bk, h_bk, r_bk, normal_strength=8.4, ao_strength=0.36)

    # 10. Brushed Dark Fluorocarbon Architectural Bronze / Anodized Aluminum
    brz_brush = tileable_fft_fbm(RES, 16, 480, 0.92, 1201, aniso_x=0.32, aniso_y=5.5)
    brz_patina = tileable_fft_fbm(RES, 3, 26, 1.3, 1213)
    bval = 0.175 + (brz_brush - 0.5) * 0.045 + (brz_patina - 0.5) * 0.025
    rgb_bz = torch.stack([bval * 1.02, bval * 1.04, bval * 1.12], dim=-1)
    h_bz = 0.45 + brz_brush * 0.24 + brz_patina * 0.10
    r_bz = 0.28 + (1.0 - brz_brush) * 0.16 + brz_patina * 0.06
    save_pbr_set("bronze", rgb_bz, h_bz, r_bz, normal_strength=2.6, ao_strength=0.12)

    # Assemble 5x2 visual verification contact sheet
    cols_sheet, rows_sheet = 5, 2
    tile_w, tile_h = 420, 420
    sheet = Image.new("RGB", (cols_sheet * tile_w, rows_sheet * tile_h), (18, 20, 25))
    for idx, (name, alb, nrm) in enumerate(PREVIEW_TILES[:10]):
        c = idx % cols_sheet
        r = idx // cols_sheet
        alb_img = Image.fromarray(alb[:1024, :1024]).resize((tile_w, tile_h), Image.Resampling.LANCZOS)
        nrm_img = Image.fromarray(nrm[:1024, :1024]).resize((148, 148), Image.Resampling.LANCZOS)
        alb_img.paste(nrm_img, (tile_w - 158, tile_h - 158))
        sheet.paste(alb_img, (c * tile_w, r * tile_h))
    sheet.save(PREVIEW_PATH, "PNG")

    dt = time.time() - t0
    print(f"Done! Baked 30 2048x2048 WebP maps + preview in {dt:.2f}s on {DEVICE}.")


if __name__ == "__main__":
    main()
