// Shell UI state: area panel, phone area sheet, help drawer, shortcuts dialog.
import type { GroupId } from '../sections.ts';

const PANEL_KEY = 'admin-area-panel-hidden';

class UiState {
  panelOpen = $state(true);
  /** The area the person chose on the rail; null = the area of the current screen. Cleared when the screen changes. */
  pickedArea = $state<GroupId | null>(null);
  mobileNav = $state(false);
  /** What the phone sheet shows: one area's panel, or the list of the areas without their own tab. */
  mobileArea = $state<GroupId | 'more'>('home');
  help = $state(false);
  shortcuts = $state(false);

  init(): void {
    try {
      this.panelOpen = localStorage.getItem(PANEL_KEY) !== '1';
    } catch {
      /* default open */
    }
  }
  togglePanel(): void {
    this.panelOpen = !this.panelOpen;
    try {
      localStorage.setItem(PANEL_KEY, this.panelOpen ? '0' : '1');
    } catch {
      /* not remembered */
    }
  }
  /** Rail click: the active area's icon shows or hides the panel; another area's icon switches to it and opens the panel. */
  chooseArea(area: GroupId, activeArea: GroupId | undefined): void {
    if (area === activeArea) return this.togglePanel();
    this.pickedArea = area;
    if (!this.panelOpen) this.togglePanel();
  }
  openMobile(area: GroupId | 'more'): void {
    this.mobileArea = area;
    this.mobileNav = true;
  }
}
export const ui = new UiState();
