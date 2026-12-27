import type { CampusRegistry } from '../core/CampusRegistry';
import type {
  AvatarSchedulePreset,
  AvatarSchool,
  DigitalAvatarAppearance,
  DigitalAvatarDescriptor,
} from '../types/campus';
import { renderSvgIcon } from './SvgIcons';

export interface AvatarDrawerOptions {
  container: HTMLElement;
  registry: CampusRegistry;
  onOpenChange?: (open: boolean) => void;
}

const SCHOOLS: Array<{ school: AvatarSchool; color: string; poi: string }> = [
  { school: 'SIST', color: '#3B6496', poi: 'SIST_QUAD' },
  { school: 'SPST', color: '#B64E3B', poi: 'SPST_QUAD' },
  { school: 'SLST', color: '#448F49', poi: 'SLST_QUAD' },
  { school: 'SCA', color: '#D97B4A', poi: 'SCA_QUAD' },
  { school: 'SEM', color: '#5F6B7A', poi: 'SEM_QUAD' },
  { school: 'BME', color: '#2C627A', poi: 'BME_QUAD' },
];

const OUTFITS: Array<{ id: DigitalAvatarAppearance['outfitStyle']; label: string }> = [
  { id: 'hoodie', label: '卫衣' },
  { id: 'lab_coat', label: '实验服' },
  { id: 'blazer', label: '学院装' },
  { id: 'sport', label: '运动服' },
  { id: 'casual', label: '休闲装' },
];

const ACCESSORIES: Array<{ id: NonNullable<DigitalAvatarAppearance['accessory']>; label: string }> = [
  { id: 'headphones', label: '耳机' },
  { id: 'backpack', label: '书包' },
  { id: 'glasses', label: '眼镜' },
  { id: 'badge', label: '工牌' },
  { id: 'none', label: '无' },
];

const PRESETS: Array<{ id: AvatarSchedulePreset; label: string }> = [
  { id: 'ACADEMIC_OWL', label: '教学楼学霸' },
  { id: 'LIBRARY_REGULAR', label: '图书馆常驻' },
  { id: 'LAB_RESEARCHER', label: '实验室科研' },
  { id: 'RIVERSIDE_WANDERER', label: '生命河漫步' },
  { id: 'SPORTS_ENTHUSIAST', label: '体育场达人' },
];

export class AvatarDrawer {
  private readonly registry: CampusRegistry;
  private readonly onOpenChange?: (open: boolean) => void;

  private readonly root: HTMLDivElement;
  private readonly nameInput: HTMLInputElement;
  private readonly feedbackEl: HTMLDivElement;
  private readonly countBadgeEl: HTMLSpanElement;

  private selectedSchool: AvatarSchool = 'SIST';
  private selectedColor = '#3B6496';
  private selectedPoi = 'SIST_QUAD';
  private selectedOutfit: DigitalAvatarAppearance['outfitStyle'] = 'hoodie';
  private selectedAccessory: NonNullable<DigitalAvatarAppearance['accessory']> = 'headphones';
  private selectedPreset: AvatarSchedulePreset = 'ACADEMIC_OWL';

  private opened = false;
  private spawnCounter = 1;

  constructor(options: AvatarDrawerOptions) {
    this.registry = options.registry;
    this.onOpenChange = options.onOpenChange;

    this.root = document.createElement('div');
    this.root.className = 'drawer-panel drawer-panel-compact ui-hidden';
    this.root.setAttribute('data-ui-interactive', 'true');
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', '学生数字人配置');

    const header = document.createElement('div');
    header.className = 'drawer-header';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'drawer-title-group';
    titleGroup.innerHTML = `${renderSvgIcon('avatar', 16)}<span>学生数字人</span>`;

    this.countBadgeEl = document.createElement('span');
    this.countBadgeEl.className = 'avatar-row-label ui-tabular';
    this.updateCountBadge();
    titleGroup.appendChild(this.countBadgeEl);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'inspect-close-btn';
    closeBtn.setAttribute('aria-label', '关闭数字人面板');
    closeBtn.innerHTML = `<span>Tab / Esc</span>${renderSvgIcon('close', 12)}`;
    closeBtn.addEventListener('click', () => this.close());

    header.append(titleGroup, closeBtn);

    const body = document.createElement('div');
    body.className = 'avatar-drawer-body';

    // Name input
    const nameRow = document.createElement('div');
    nameRow.className = 'avatar-row';
    const nameLabel = document.createElement('span');
    nameLabel.className = 'avatar-row-label';
    nameLabel.textContent = '数字人昵称';

    this.nameInput = document.createElement('input');
    this.nameInput.type = 'text';
    this.nameInput.className = 'avatar-input';
    this.nameInput.maxLength = 18;
    this.nameInput.value = '新生数字人 · 25';
    this.nameInput.placeholder = '输入校园昵称';
    nameRow.append(nameLabel, this.nameInput);

    // School chips
    const schoolRow = this.buildChipRow(
      '所属学院',
      SCHOOLS.map((s) => ({
        id: s.school,
        label: s.school,
        swatch: s.color,
      })),
      () => this.selectedSchool,
      (id) => {
        const found = SCHOOLS.find((s) => s.school === id);
        if (found) {
          this.selectedSchool = found.school;
          this.selectedColor = found.color;
          this.selectedPoi = found.poi;
        }
      }
    );

    // Outfit chips
    const outfitRow = this.buildChipRow(
      '服装风格',
      OUTFITS.map((o) => ({ id: o.id, label: o.label })),
      () => this.selectedOutfit,
      (id) => {
        this.selectedOutfit = id as DigitalAvatarAppearance['outfitStyle'];
      }
    );

    // Accessory chips
    const accRow = this.buildChipRow(
      '校园配饰',
      ACCESSORIES.map((a) => ({ id: a.id, label: a.label })),
      () => this.selectedAccessory,
      (id) => {
        this.selectedAccessory = id as NonNullable<DigitalAvatarAppearance['accessory']>;
      }
    );

    // Schedule preset chips
    const presetRow = this.buildChipRow(
      '日常日程',
      PRESETS.map((p) => ({ id: p.id, label: p.label })),
      () => this.selectedPreset,
      (id) => {
        this.selectedPreset = id as AvatarSchedulePreset;
      }
    );

    // Spawn button
    const spawnBtn = document.createElement('button');
    spawnBtn.type = 'button';
    spawnBtn.className = 'avatar-spawn-btn';
    spawnBtn.innerHTML = `${renderSvgIcon('npc', 15)}<span>投放漫游</span>`;
    spawnBtn.addEventListener('click', () => this.spawnCurrentAvatar());

    this.feedbackEl = document.createElement('div');
    this.feedbackEl.className = 'avatar-feedback';

    body.append(nameRow, schoolRow, outfitRow, accRow, presetRow, spawnBtn, this.feedbackEl);
    this.root.append(header, body);
    options.container.appendChild(this.root);
  }

  private buildChipRow(
    label: string,
    items: Array<{ id: string; label: string; swatch?: string }>,
    getActive: () => string,
    onSelect: (id: string) => void
  ): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'avatar-row';

    const labelEl = document.createElement('span');
    labelEl.className = 'avatar-row-label';
    labelEl.textContent = label;

    const group = document.createElement('div');
    group.className = 'avatar-chip-group';

    const buttons: HTMLButtonElement[] = [];
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `avatar-chip${getActive() === item.id ? ' is-active' : ''}`;
      if (item.swatch) {
        const swatch = document.createElement('span');
        swatch.className = 'avatar-swatch';
        swatch.style.backgroundColor = item.swatch;
        btn.appendChild(swatch);
      }
      const txt = document.createElement('span');
      txt.textContent = item.label;
      btn.appendChild(txt);

      btn.addEventListener('click', () => {
        onSelect(item.id);
        for (let i = 0; i < buttons.length; i++) {
          buttons[i].classList.toggle('is-active', items[i].id === item.id);
        }
      });

      buttons.push(btn);
      group.appendChild(btn);
    }

    row.append(labelEl, group);
    return row;
  }

  private spawnCurrentAvatar(): void {
    const rawName = this.nameInput.value.trim();
    const displayName = rawName.length > 0 ? rawName : `${this.selectedSchool} 同学`;
    const avatarId = `custom_avatar_${Date.now().toString(36)}_${this.spawnCounter++}`;

    const descriptor: DigitalAvatarDescriptor = {
      schemaVersion: '1.0',
      avatarId,
      displayName,
      school: this.selectedSchool,
      bioLine: `${this.selectedSchool} 数字人 · 自主漫游中`,
      modelType: 'procedural_anime',
      homeDormNodeId: 'DORM_01_COURT',
      preferredPoiNodeIds: [this.selectedPoi, 'LIB_PLAZA', 'CANTEEN_2_DOOR'],
      schedulePreset: this.selectedPreset,
      appearance: {
        heightScale: 1.0,
        hairStyle: this.selectedOutfit === 'lab_coat' ? 'short' : 'ponytail',
        hairColor: '#252834',
        outfitStyle: this.selectedOutfit,
        primaryColor: this.selectedColor,
        accentColor: '#A6192E',
        accessory: this.selectedAccessory,
      },
    };

    const res = this.registry.registerAvatar(descriptor);
    this.updateCountBadge();
    if (res.ok) {
      this.feedbackEl.textContent = `已投放「${displayName}」至校园路网`;
    } else {
      this.feedbackEl.textContent = res.errors?.[0] ?? '注册失败';
    }
  }

  private updateCountBadge(): void {
    this.countBadgeEl.textContent = `(${this.registry.getAvatars().length})`;
  }

  open(): void {
    if (this.opened) return;
    this.opened = true;
    this.updateCountBadge();
    this.root.classList.remove('ui-hidden');
    this.onOpenChange?.(true);
  }

  close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.root.classList.add('ui-hidden');
    this.onOpenChange?.(false);
  }

  toggle(): boolean {
    if (this.opened) {
      this.close();
    } else {
      this.open();
    }
    return this.opened;
  }

  isOpen(): boolean {
    return this.opened;
  }

  dispose(): void {
    this.root.remove();
  }
}
