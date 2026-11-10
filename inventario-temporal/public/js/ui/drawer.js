const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Menú lateral que en pantallas angostas se vuelve cajón: abre con su botón y cierra con
// Esc, con el overlay o al navegar. Mientras está abierto, el resto queda inerte y el foco no sale.
export function createDrawer({ panel, toggle, overlay, background, query }) {
  const narrow = window.matchMedia(query);
  let open = false;

  function apply() {
    const active = open && narrow.matches;
    panel.classList.toggle('is-open', active);
    overlay.hidden = !active;
    background.inert = active;
    toggle.setAttribute('aria-expanded', String(active));
    // Cerrado en celular no se puede enfocar; en escritorio siempre está visible.
    panel.inert = narrow.matches && !active;
  }

  function show() {
    open = true;
    apply();
    panel.querySelector(FOCUSABLE)?.focus();
  }

  function hide({ restoreFocus = true } = {}) {
    if (!open) return;
    open = false;
    apply();
    if (restoreFocus && narrow.matches) toggle.focus();
  }

  function onKeys(event) {
    if (!open || !narrow.matches) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      hide();
    } else if (event.key === 'Tab') {
      const items = [...panel.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  const onChange = () => {
    open = false;
    apply();
  };
  toggle.addEventListener('click', () => (open ? hide() : show()));
  overlay.addEventListener('click', () => hide());
  document.addEventListener('keydown', onKeys);
  narrow.addEventListener('change', onChange);
  apply();

  return {
    // Devuelve si estaba abierto, para que quien lo cierra decida adónde va el foco.
    close() {
      const wasOpen = open && narrow.matches;
      hide({ restoreFocus: false });
      return wasOpen;
    },
    hide,
    destroy() {
      document.removeEventListener('keydown', onKeys);
      narrow.removeEventListener('change', onChange);
    },
  };
}
