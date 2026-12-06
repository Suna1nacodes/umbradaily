// Controls for the demo studio. record-video.mjs drives these through the DevTools protocol.
(function () {
  var phone = document.getElementById('phone');
  var touch = document.getElementById('touch');
  var caption = document.getElementById('caption');
  var captionTitle = document.getElementById('caption-title');
  var captionSub = document.getElementById('caption-sub');
  var card = document.getElementById('card');
  var cardLine = document.getElementById('card-line');
  var cardMeta = document.getElementById('card-meta');

  var CARDS = {
    title: { line: 'A daily shadow puzzle for Reddit', meta: 'Reddit Game of the Day Hackathon 2026' },
    end: { line: 'A new gate opens every day.', meta: 'Play it on r/umbradaily_dev' },
  };

  function frameOrigin() {
    var box = phone.getBoundingClientRect();
    return { x: box.left, y: box.top };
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

  /** Walks nested frames to an element; x and y are the offset of the document it sits in. */
  function walk(path) {
    var origin = frameOrigin();
    var x = origin.x;
    var y = origin.y;
    var doc = phone.contentDocument;
    for (var i = 0; i < path.length; i++) {
      var node = doc && find(doc, path[i]);
      if (!node) return null;
      if (i === path.length - 1) return { node: node, doc: doc, x: x, y: y };
      var box = node.getBoundingClientRect();
      x += box.left;
      y += box.top;
      doc = node.contentDocument;
    }
    return null;
  }

  window.studio = {
    caption: function (title, sub) {
      caption.classList.add('is-out');
      window.setTimeout(function () {
        captionTitle.textContent = title;
        captionSub.textContent = sub || '';
        caption.classList.remove('is-out');
      }, 280);
    },

    card: function (kind) {
      if (!kind) {
        delete card.dataset.visible;
        return;
      }
      cardLine.textContent = CARDS[kind].line;
      cardMeta.textContent = CARDS[kind].meta;
      card.classList.remove('is-lit');
      card.dataset.visible = '';
      void card.offsetWidth;
      card.classList.add('is-lit');
    },

    phone: function (url) {
      phone.src = url;
    },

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
      return { x: found.x + cx, y: found.y + cy };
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
      var fx = found.x + box.left + box.width / 2;
      var fy = found.y + box.top + box.height / 2;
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
