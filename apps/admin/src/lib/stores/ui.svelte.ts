// Shell UI state: sidebar, mobile drawer, help drawer, shortcuts dialog.
const KEY = 'admin-sidebar-collapsed';

class UiState {
  collapsed = $state(false);
  mobileNav = $state(false);
  help = $state(false);
  shortcuts = $state(false);

  init(): void {
    try {
      this.collapsed = localStorage.getItem(KEY) === '1';
    } catch {
      /* default expanded */
    }
  }
  toggleSidebar(): void {
    this.collapsed = !this.collapsed;
    try {
      localStorage.setItem(KEY, this.collapsed ? '1' : '0');
    } catch {
      /* not remembered */
    }
  }
}
export const ui = new UiState();
