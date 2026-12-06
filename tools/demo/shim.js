// Stands in for the Reddit host frame during the local demo.
// Devvit's client sends effects (open the game, go to a post, log in) to the parent window;
// here the demo answers them by navigating between its own pages.
(function () {
  var params = new URLSearchParams(location.search);

  function withParams(page, changes) {
    var next = new URLSearchParams(params);
    Object.keys(changes || {}).forEach(function (key) {
      if (changes[key] === null) next.delete(key);
      else next.set(key, changes[key]);
    });
    var query = next.toString();
    return page + (query ? '?' + query : '');
  }

  // The page that stands for the whole post: the top window, or the phone inside the video studio
  function appRoot() {
    var root = window;
    try {
      while (root.parent !== root && !root.parent.document.getElementById('studio')) root = root.parent;
    } catch (error) {
      // A parent from another origin ends the walk
    }
    return root;
  }

  function go(url) {
    appRoot().location.href = url;
  }

  // The feed card's play button asks Reddit to expand the post; the demo opens the game page.
  document.addEventListener(
    'click',
    function (event) {
      var target = event.target instanceof Element ? event.target.closest('#play') : null;
      if (!target || !document.getElementById('screen')) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      go(withParams('/game.html'));
    },
    true
  );

  window.addEventListener('message', function (event) {
    var message = event.data;
    if (!message || message.type !== 'devvit-internal') return;
    var navigate = message.navigateToUrl || (message.effect && message.effect.navigateToUrl);
    if (navigate && /\/comments\//.test(navigate.url)) {
      // Going to today's post
      var root = appRoot();
      go(withParams(root.document.body.hasAttribute('data-feed') ? root.location.pathname : '/game.html', { day: null }));
      return;
    }
    if (navigate) {
      console.info('[demo] would open', navigate.url);
      return;
    }
    // A login prompt: the demo signs you in as demo_player
    if (message.loginPrompt) go(withParams(location.pathname, { anon: null }));
  });
})();
