/*!
 * Mobius Hotel · widget do motor de reservas direto.
 * Uso no site do hotel:
 *   <div data-mobius-book="SLUG" data-mode="bar"></div>
 *   <script async src="https://SEU-APP/mobius-book.js"></script>
 * data-mode: bar (datas + hóspedes) · calendar (calendário de preços) · button
 * data-target: _top (padrão) | _blank · data-color: #RRGGBB · data-label (button)
 */
(function () {
  var script = document.currentScript;
  var origin;
  try { origin = new URL(script && script.src ? script.src : location.href).origin; } catch (e) { return; }

  function mount(el) {
    if (el.getAttribute('data-mobius-mounted')) return;
    el.setAttribute('data-mobius-mounted', '1');
    var slug = (el.getAttribute('data-mobius-book') || '').replace(/[^A-Za-z0-9-]/g, '');
    if (!slug) return;
    var mode = el.getAttribute('data-mode') || 'bar';
    var target = el.getAttribute('data-target') === '_blank' ? '_blank' : '_top';
    var color = (el.getAttribute('data-color') || '').replace(/[^#0-9A-Fa-f]/g, '').slice(0, 7);
    var params = new URLSearchParams({ utm_source: 'site', utm_medium: 'widget', embed_host: location.hostname });

    if (mode === 'button') {
      var a = document.createElement('a');
      a.href = origin + '/book/' + encodeURIComponent(slug) + '?' + params.toString();
      a.target = target;
      a.rel = 'noopener';
      a.textContent = el.getAttribute('data-label') || 'Reservar';
      a.style.cssText = 'display:inline-flex;align-items:center;gap:8px;padding:13px 24px;border-radius:999px;' +
        'font:500 15px/1 Inter,system-ui,sans-serif;text-decoration:none;color:#fff;box-shadow:0 8px 22px -10px rgba(0,0,0,.45);' +
        'background:' + (/^#[0-9A-Fa-f]{6}$/.test(color) ? color : '#BF5216');
      el.appendChild(a);
      return;
    }

    params.set('mode', mode === 'calendar' ? 'calendar' : 'bar');
    params.set('target', target);
    if (/^#[0-9A-Fa-f]{6}$/.test(color)) params.set('color', color.slice(1));
    var f = document.createElement('iframe');
    f.src = origin + '/book/' + encodeURIComponent(slug) + '/embed?' + params.toString();
    f.title = 'Reservar';
    f.loading = 'lazy';
    f.setAttribute('allowtransparency', 'true');
    f.style.cssText = 'width:100%;border:0;display:block;background:transparent;color-scheme:normal;height:' +
      (mode === 'calendar' ? 520 : 150) + 'px';
    el.appendChild(f);
    window.addEventListener('message', function (e) {
      if (e.origin !== origin || e.source !== f.contentWindow || !e.data || e.data.type !== 'mobius-book:resize') return;
      var h = Math.max(80, Math.min(1400, e.data.height | 0));
      f.style.height = h + 'px';
    });
  }

  function scan() {
    var els = document.querySelectorAll('[data-mobius-book]');
    for (var i = 0; i < els.length; i++) mount(els[i]);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan); else scan();
})();
