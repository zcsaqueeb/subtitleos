// Hides the browser's "link preview" (the target URL shown in the corner of
// the window while hovering a link) without breaking links.
//
// How: while an anchor is only being hovered, its `href` is temporarily moved
// to a `data-href` attribute, so there is nothing for the status bar to show.
// The attribute is restored the moment it matters again — pressing the button,
// focusing (keyboard users), right-clicking (context menu with "Copy link
// address"), clicking, or leaving the element/page. Navigation itself always
// happens with the real href back in place.

const PENDING = "data-href";

function restore(el: Element): void {
  const href = el.getAttribute(PENDING);
  if (href !== null) {
    el.setAttribute("href", href);
    el.removeAttribute(PENDING);
  }
}

function restoreAll(root: Document | ParentNode): void {
  root.querySelectorAll(`a[${PENDING}]`).forEach(restore);
}

export function installLinkPreviewMask(): () => void {
  if (typeof window === "undefined") return () => {};

  const hide = (anchor: HTMLAnchorElement): void => {
    if (!anchor.hasAttribute("href") || anchor.hasAttribute(PENDING)) return;
    const href = anchor.getAttribute("href");
    if (href === null || href === "#") return;
    anchor.setAttribute(PENDING, href);
    anchor.removeAttribute("href");
  };

  const closestAnchor = (target: EventTarget | null): HTMLAnchorElement | null =>
    target instanceof Element ? target.closest("a") : null;

  const onPointerOver = (event: PointerEvent): void => {
    if (event.pointerType && event.pointerType !== "mouse") return;
    const anchor = closestAnchor(event.target);
    if (anchor?.hasAttribute("href")) hide(anchor);
  };

  const onPointerOut = (event: PointerEvent): void => {
    const anchor = closestAnchor(event.target);
    if (anchor) restore(anchor);
    if (!event.relatedTarget) restoreAll(document);
  };

  // Any button press (left / right / middle) restores the href first so the
  // click, middle-click tab-open and the context menu behave natively.
  const onPointerDown = (): void => restoreAll(document);

  const onFocusIn = (event: FocusEvent): void => {
    const anchor = closestAnchor(event.target);
    if (anchor) restore(anchor);
  };

  // Keyboard Tab (focus follows) and any click: put real hrefs back before the
  // default action is resolved, so navigation works even if the pointer never
  // generated a pointerdown (e.g. programmatic .click()).
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Tab") restoreAll(document);
  };
  const onClick = (event: MouseEvent): void => {
    const anchor = closestAnchor(event.target);
    if (anchor?.hasAttribute(PENDING)) restore(anchor);
  };

  const onBlurWindow = (): void => restoreAll(document);
  const onVisibility = (): void => {
    if (document.visibilityState === "hidden") restoreAll(document);
  };
  const onPageHide = (): void => restoreAll(document);

  window.addEventListener("pointerover", onPointerOver, true);
  window.addEventListener("pointerout", onPointerOut, true);
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("click", onClick, true);
  window.addEventListener("focusin", onFocusIn, true);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("blur", onBlurWindow);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onPageHide);

  return () => {
    restoreAll(document);
    window.removeEventListener("pointerover", onPointerOver, true);
    window.removeEventListener("pointerout", onPointerOut, true);
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("focusin", onFocusIn, true);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("blur", onBlurWindow);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", onPageHide);
  };
}
