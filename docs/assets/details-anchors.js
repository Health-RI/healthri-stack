// Open the collapsible block (and any collapsed parents) that the URL hash
// points at. Ids on <details> come from docs/hooks/details_anchors.py.
(() => {
  const openTarget = () => {
    const id = decodeURIComponent(location.hash.slice(1));
    const target = id ? document.getElementById(id) : null;
    if (!target) {
      return;
    }
    for (let el = target; el; el = el.parentElement) {
      if (el instanceof HTMLDetailsElement) {
        el.open = true;
      }
    }
    target.scrollIntoView();
  };
  window.addEventListener('hashchange', openTarget);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', openTarget);
  } else {
    openTarget();
  }
})();
