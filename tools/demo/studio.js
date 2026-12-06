// Controls for the trailer studio. record-video.mjs drives these through the DevTools protocol.
(function () {
  var body = document.body;
  var phone = document.getElementById('phone');
  var touch = document.getElementById('touch');
  var captionTitle = document.getElementById('caption-title');
  var captionSub = document.getElementById('caption-sub');
  var card = document.getElementById('card');
  var cardLine = document.getElementById('card-line');
  var cardCta = document.getElementById('card-cta');
  var cardMeta = document.getElementById('card-meta');
  var flash = document.getElementById('flash');

  var CARDS = {
    title: { line: 'Every shadow hides a shape.', cta: '', meta: '' },
    end: { line: 'A new gate opens every day.', cta: 'Play free on Reddit', meta: 'r/umbradaily_dev' },
  };

  // Lantern dust drifting up through the sky
  var motes = document.getElementById('motes');
  for (var m = 0; m < 34; m++) {
    var dot = document.createElement('span');
    dot.style.left = Math.round(Math.random() * 1536) + 'px';
    dot.style.top = Math.round(200 + Math.random() * 700) + 'px';
    dot.style.setProperty('--size', (1.5 + Math.random() * 3).toFixed(1) + 'px');
    dot.style.setProperty('--time', (7 + Math.random() * 8).toFixed(1) + 's');
    dot.style.setProperty('--delay', (-Math.random() * 12).toFixed(1) + 's');
    dot.style.setProperty('--dx', Math.round(Math.random() * 120 - 60) + 'px');
    motes.appendChild(dot);
  }

  // The game skips its how-to sheet; the trailer explains instead
  try {
    localStorage.setItem('umbra:seen-help', '1');
  } catch (error) {
    // Storage can be unavailable
  }

  /** How much the camera has scaled the phone's screen. */
  function scale() {
    return phone.getBoundingClientRect().width / phone.offsetWidth || 1;
  }

  /** Finds an element through nested frames. Each step is a selector, or "selector|text" to match by text. */
  function find(doc, step) {
    var parts = step.split('|');
    var nodes = doc.querySelectorAll(parts[0]);
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (parts.length > 1 && node.textContent.trim() !== parts[1]) continue;
      var box = node.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) return node;
    }
    return null;
  }

  /** Walks nested frames to an element; x and y are where its document starts, in studio pixels. */
  function walk(path) {
    var frame = phone.getBoundingClientRect();
    var s = scale();
    var x = frame.left;
    var y = frame.top;
    var doc = phone.contentDocument;
    for (var i = 0; i < path.length; i++) {
      var node = doc && find(doc, path[i]);
      if (!node) return null;
      if (i === path.length - 1) return { node: node, doc: doc, x: x, y: y, s: s };
      var box = node.getBoundingClientRect();
      x += box.left * s;
      y += box.top * s;
      doc = node.contentDocument;
    }
    return null;
  }

  window.studio = {
    caption: function (title, sub) {
      captionTitle.classList.add('is-out');
      captionSub.classList.remove('is-in');
      window.setTimeout(function () {
        captionTitle.classList.remove('is-out', 'is-in');
        captionTitle.textContent = '';
        (title || '').split(' ').forEach(function (word, i) {
          var span = document.createElement('span');
          span.className = 'word';
          span.style.setProperty('--i', String(i));
          span.textContent = word;
          captionTitle.appendChild(span);
          captionTitle.appendChild(document.createTextNode(' '));
        });
        captionSub.textContent = sub || '';
        void captionTitle.offsetWidth;
        captionTitle.classList.add('is-in');
        if (sub) captionSub.classList.add('is-in');
      }, 260);
    },

    shot: function (name) {
      body.dataset.shot = name;
    },

    flash: function () {
      flash.classList.remove('is-on');
      void flash.offsetWidth;
      flash.classList.add('is-on');
    },

    card: function (kind) {
      if (!kind) {
        delete card.dataset.visible;
        return;
      }
      cardLine.textContent = CARDS[kind].line;
      cardCta.textContent = CARDS[kind].cta;
      cardMeta.textContent = CARDS[kind].meta;
      card.classList.remove('is-lit');
      card.dataset.visible = '';
      void card.offsetWidth;
      card.classList.add('is-lit');
    },

    phone: function (url) {
      phone.src = url;
    },

    scale: scale,

    /** True once the page in the phone has finished starting. */
    ready: function () {
      try {
        var doc = phone.contentDocument;
        if (!doc || doc.readyState !== 'complete') return false;
        var game = doc.getElementById('game');
        if (game) return game.getAttribute('aria-busy') === 'false';
        var frame = doc.getElementById('frame');
        var splash = frame && frame.contentDocument && frame.contentDocument.getElementById('card');
        return Boolean(splash && splash.hasAttribute('data-ready'));
      } catch (error) {
        return false;
      }
    },

    /** The centre of an element in the phone, in studio coordinates. */
    locate: function (path) {
      var found = walk(path);
      if (!found) return null;
      // Only a point the finger can actually reach: not scrolled away or under another layer.
      var box = found.node.getBoundingClientRect();
      var cx = box.left + box.width / 2;
      var cy = box.top + box.height / 2;
      var hit = found.doc.elementFromPoint(cx, cy);
      if (!hit || (hit !== found.node && !found.node.contains(hit))) return null;
      var sx = found.x + cx * found.s;
      var sy = found.y + cy * found.s;
      if (sx < 0 || sy < 0 || sx > 1536 || sy > 864) return null;
      return { x: sx, y: sy };
    },

    /**
     * Scrolls an element by dy over ms with a finger swiping across it. Wheel events step the
     * scroll in jumps under load, so this eases scrollTop frame by frame instead.
     */
    swipe: function (path, dy, ms) {
      var found = walk(path);
      if (!found) return false;
      var node = found.node;
      var view = found.doc.defaultView;
      var box = node.getBoundingClientRect();
      var fx = found.x + (box.left + box.width / 2) * found.s;
      var fy = found.y + (box.top + box.height / 2) * found.s;
      var travel = Math.max(-160, Math.min(160, dy * 0.5));
      var from = node.scrollTop;
      var start = 0;
      window.studio.touch(fx, fy + travel / 2, 'down');
      return new Promise(function (resolve) {
        function step(now) {
          if (!start) start = now;
          var t = Math.min(1, (now - start) / ms);
          var eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
          node.scrollTop = from + dy * eased;
          window.studio.touch(fx, fy + travel / 2 - travel * eased, 'down');
          if (t < 1) {
            view.requestAnimationFrame(step);
          } else {
            window.studio.touch(fx, fy - travel / 2, 'up');
            resolve(true);
          }
        }
        view.requestAnimationFrame(step);
      });
    },

    /** Reads a value from the game page, for closing the loop while holding a button. */
    read: function (selector) {
      var node = phone.contentDocument && phone.contentDocument.querySelector(selector);
      return node ? node.textContent : null;
    },

    has: function (selector) {
      return Boolean(phone.contentDocument && phone.contentDocument.querySelector(selector));
    },

    touch: function (x, y, state) {
      touch.style.left = x + 'px';
      touch.style.top = y + 'px';
      if (state === 'up') {
        delete touch.dataset.down;
        delete touch.dataset.visible;
      } else {
        touch.dataset.visible = '';
        if (state === 'down') touch.dataset.down = '';
      }
    },
  };
})();
