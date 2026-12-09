// Nexora Dash Cam — embeddable signup form.
// Paste this into any HTML page:
//   <div data-nexora-form></div>
//   <script src="https://nexora-mail-sender.onrender.com/embed.js"></script>
// The form posts to /api/subscribe on the server that served this file.
(function () {
  var scripts = document.getElementsByTagName('script');
  var thisScript = scripts[scripts.length - 1];
  var base = thisScript && thisScript.src ? thisScript.src.replace(/\/embed\.js.*$/, '') : '';

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function buildForm(mount) {
    var wrap = document.createElement('div');
    wrap.className = 'nexora-form';
    wrap.setAttribute('style', 'max-width:420px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:20px;box-sizing:border-box');
    wrap.innerHTML =
      '<div style="background:#000;padding:12px;border-radius:8px;text-align:center;margin-bottom:14px">' +
      '<span style="color:#fff;font-weight:800;letter-spacing:.04em">NEXORA <span style="color:#ff7a1a">DASH CAM</span></span></div>' +
      '<div style="font-weight:700;font-size:16px;margin-bottom:4px">Get launch updates &amp; offers</div>' +
      '<div style="color:#6b7280;font-size:13px;line-height:1.5;margin-bottom:12px">Join the Nexora Dash Cam list — new features, setup tips and subscriber-only launch offers.</div>' +
      '<form>' +
      '<label style="display:block;font-size:13px;font-weight:600;margin:8px 0 4px">Name</label>' +
      '<input name="name" type="text" placeholder="Your name" style="width:100%;padding:10px;border:1px solid #d1d5db;border-radius:8px;box-sizing:border-box">' +
      '<label style="display:block;font-size:13px;font-weight:600;margin:8px 0 4px">Email</label>' +
      '<input name="email" type="email" placeholder="you@example.com" required style="width:100%;padding:10px;border:1px solid #d1d5db;border-radius:8px;box-sizing:border-box">' +
      '<label style="display:block;font-size:13px;font-weight:600;margin:8px 0 4px">Phone (optional — for SMS updates)</label>' +
      '<input name="phone" type="tel" placeholder="+1 555 123 4567" style="width:100%;padding:10px;border:1px solid #d1d5db;border-radius:8px;box-sizing:border-box">' +
      '<button type="submit" style="width:100%;background:#111827;color:#fff;border:0;padding:12px;border-radius:8px;font-weight:700;cursor:pointer;margin-top:14px">Subscribe — it\'s free</button>' +
      '<p class="nexora-msg" style="margin:12px 0 0;font-weight:600;font-size:14px;line-height:1.5"></p>' +
      '<p style="margin:8px 0 0;color:#6b7280;font-size:12px">Unsubscribe anytime by replying "Unsubscribe".</p>' +
      '</form>';
    mount.appendChild(wrap);

    var form = wrap.querySelector('form');
    var msg = wrap.querySelector('.nexora-msg');
    var btn = wrap.querySelector('button');
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var email = form.email.value.trim();
      var name = form.name.value.trim();
      var phone = form.phone ? form.phone.value.trim() : '';
      if (!email) { msg.style.color = '#b91c1c'; msg.textContent = 'Please enter your email address.'; return; }
      btn.disabled = true; btn.textContent = 'Subscribing…'; msg.textContent = '';
      fetch(base + '/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name, email: email, location: 'USA', phone: phone, source: 'embed' })
      })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; }); })
        .then(function (res) {
          if (!res.ok) throw new Error(res.d.error || 'Something went wrong.');
          msg.style.color = '#166534';
          msg.textContent = res.d.already ? "You're already on the list — welcome back!" : "You're in — welcome to Nexora Dash Cam!";
          if (!res.d.already) form.reset();
        })
        .catch(function (err) {
          msg.style.color = '#b91c1c';
          msg.textContent = 'Sorry, that did not work: ' + esc(err.message) + ' Please try again.';
        })
        .finally(function () { btn.disabled = false; btn.textContent = "Subscribe — it's free"; });
    });
  }

  function init() {
    var mounts = document.querySelectorAll('[data-nexora-form]');
    if (!mounts.length && thisScript && thisScript.parentNode) {
      var holder = document.createElement('div');
      holder.setAttribute('data-nexora-form', '');
      thisScript.parentNode.insertBefore(holder, thisScript);
      mounts = [holder];
    }
    for (var i = 0; i < mounts.length; i++) buildForm(mounts[i]);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
