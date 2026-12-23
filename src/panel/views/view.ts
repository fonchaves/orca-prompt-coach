export type View = {
  readonly element: HTMLElement
  /** Runs each time the tab is shown. */
  onShow(): void
}
