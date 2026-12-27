import type { EventBus } from '../core/EventBus';
import type { DialogueTopic, InspectOpenPayload } from '../types/campus';
import { renderSvgIcon } from './SvgIcons';

export interface InspectBarOptions {
  container: HTMLElement;
  eventBus: EventBus;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined') return false;
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export class InspectBar {
  private readonly eventBus: EventBus;
  private readonly root: HTMLDivElement;
  private readonly iconEl: HTMLSpanElement;
  private readonly titleEl: HTMLSpanElement;
  private readonly statusWrapEl: HTMLSpanElement;
  private readonly statusDotEl: HTMLSpanElement;
  private readonly statusLabelEl: HTMLSpanElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly topicsEl: HTMLDivElement;
  private readonly hintEl: HTMLDivElement;

  private opened = false;
  private currentTopics: DialogueTopic[] = [];
  private selectedTopicIndex = -1;
  private activeLineCount = 0;
  private readonly unsubs: Array<() => void> = [];
  private readonly onKeyDown: (e: KeyboardEvent) => void;

  constructor(options: InspectBarOptions) {
    this.eventBus = options.eventBus;

    this.root = document.createElement('div');
    this.root.className = 'inspect-strip ui-hidden';
    this.root.setAttribute('data-ui-interactive', 'true');
    this.root.setAttribute('role', 'region');
    this.root.setAttribute('aria-label', '校园信息检视条');

    const header = document.createElement('div');
    header.className = 'inspect-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'inspect-title-wrap';

    this.iconEl = document.createElement('span');
    this.iconEl.className = 'inspect-icon';

    this.titleEl = document.createElement('span');
    this.titleEl.className = 'inspect-title';

    this.statusWrapEl = document.createElement('span');
    this.statusWrapEl.className = 'inspect-status ui-hidden';

    this.statusDotEl = document.createElement('span');
    this.statusDotEl.className = 'status-dot';

    this.statusLabelEl = document.createElement('span');
    this.statusWrapEl.append(this.statusDotEl, this.statusLabelEl);

    titleWrap.append(this.iconEl, this.titleEl, this.statusWrapEl);

    this.closeBtn = document.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'inspect-close-btn';
    this.closeBtn.setAttribute('aria-label', '关闭检视');
    this.closeBtn.innerHTML = `<span>Esc</span>${renderSvgIcon('close', 12)}`;
    this.closeBtn.addEventListener('click', () => this.close());

    header.append(titleWrap, this.closeBtn);

    this.bodyEl = document.createElement('div');
    this.bodyEl.className = 'inspect-body';

    this.topicsEl = document.createElement('div');
    this.topicsEl.className = 'inspect-topics ui-hidden';

    this.hintEl = document.createElement('div');
    this.hintEl.className = 'inspect-hint ui-hidden';

    this.root.append(header, this.bodyEl, this.topicsEl, this.hintEl);
    options.container.appendChild(this.root);

    this.unsubs.push(
      this.eventBus.on('inspect:open', (payload) => {
        this.open(payload);
      }),
      this.eventBus.on('inspect:close', () => {
        this.hideInternal();
      })
    );

    this.onKeyDown = (e: KeyboardEvent) => {
      if (!this.opened) return;
      if (e.code === 'Escape') {
        this.close();
        return;
      }
      if (isTypingTarget(e.target)) return;
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        this.advanceOrClose();
        return;
      }
      if (e.code === 'Digit1' && this.currentTopics[0]) {
        this.selectTopic(0);
      } else if (e.code === 'Digit2' && this.currentTopics[1]) {
        this.selectTopic(1);
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDown);
    }
  }

  open(payload: InspectOpenPayload): void {
    this.opened = true;
    this.iconEl.innerHTML = renderSvgIcon(payload.iconId, 16);
    this.titleEl.textContent = payload.title;

    if (payload.status) {
      this.statusDotEl.className = `status-dot is-${payload.status.statusCode}`;
      this.statusLabelEl.textContent = payload.status.label;
      this.statusWrapEl.classList.remove('ui-hidden');
    } else {
      this.statusWrapEl.classList.add('ui-hidden');
    }

    const clampedLines = payload.lines.slice(0, 2);
    this.renderLines(clampedLines);

    this.currentTopics = (payload.topics ?? []).slice(0, 2);
    this.selectedTopicIndex = -1;
    this.topicsEl.innerHTML = '';
    if (this.currentTopics.length > 0) {
      this.currentTopics.forEach((topic, idx) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'inspect-topic-chip';
        chip.textContent = `[${idx + 1}] ${topic.label}`;
        chip.addEventListener('click', () => this.selectTopic(idx));
        this.topicsEl.appendChild(chip);
      });
      this.topicsEl.classList.remove('ui-hidden');
    } else {
      this.topicsEl.classList.add('ui-hidden');
    }

    const hintText =
      payload.hint ||
      (this.currentTopics.length > 0
        ? '按 [1]/[2] 追问 · [E]/[Space] 继续 · [Esc] 关闭'
        : '');
    if (hintText) {
      this.hintEl.textContent = hintText;
      this.hintEl.classList.remove('ui-hidden');
    } else {
      this.hintEl.classList.add('ui-hidden');
    }

    this.root.classList.remove('ui-hidden');
  }

  private renderLines(lines: string[]): void {
    this.bodyEl.innerHTML = '';
    const trimmed = lines.slice(0, 2);
    this.activeLineCount = trimmed.length;
    for (const text of trimmed) {
      const p = document.createElement('p');
      p.className = 'inspect-line';
      p.textContent = text;
      this.bodyEl.appendChild(p);
    }
  }

  private selectTopic(index: number): void {
    const topic = this.currentTopics[index];
    if (!topic) return;
    this.selectedTopicIndex = index;
    this.renderLines([topic.line]);
    const chips = this.topicsEl.querySelectorAll('.inspect-topic-chip');
    chips.forEach((el, i) => el.classList.toggle('is-active', i === index));
  }

  /**
   * Cycles to the next dialogue topic if any remain unselected; otherwise closes cleanly.
   */
  advanceOrClose(): boolean {
    if (!this.opened) return false;
    const nextIdx = this.selectedTopicIndex + 1;
    if (nextIdx < this.currentTopics.length) {
      this.selectTopic(nextIdx);
      return true;
    }
    this.close();
    return true;
  }

  close(): void {
    if (!this.opened) return;
    this.hideInternal();
    this.eventBus.emit('inspect:close');
  }

  private hideInternal(): void {
    this.opened = false;
    this.activeLineCount = 0;
    this.selectedTopicIndex = -1;
    this.currentTopics = [];
    this.root.classList.add('ui-hidden');
  }

  isOpen(): boolean {
    return this.opened;
  }

  getLineCount(): number {
    return this.opened ? this.activeLineCount : 0;
  }

  dispose(): void {
    for (const unsub of this.unsubs) unsub();
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDown);
    }
    this.root.remove();
  }
}
