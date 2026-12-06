(function () {
  var params = new URLSearchParams(location.search);
  var query = params.toString();
  var frame = document.getElementById('frame');
  frame.src = '/splash.html' + (query ? '?' + query : '');

  var today = new Date().toISOString().slice(0, 10);
  var day = params.get('day') || today;
  var first = Date.UTC(2026, 10, 26);
  var number = Math.max(1, Math.round((Date.parse(day + 'T00:00:00Z') - first) / 86400000) + 1);
  var label = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(day + 'T00:00:00Z'));
  document.getElementById('post-title').textContent = 'Umbra Daily #' + number + ': ' + label;

  var older = new Date(Date.parse(today + 'T00:00:00Z') - 4 * 86400000).toISOString().slice(0, 10);
  var choices = [
    ['demo_player, first visit', ''],
    ['lantern_keeper, with a streak and a shadow army', 'user=lantern_keeper'],
    ['Logged out', 'anon=1'],
    ['An older gate (' + older + ', practice)', 'day=' + older],
  ];
  var list = document.getElementById('links');
  choices.forEach(function (choice) {
    var item = document.createElement('li');
    var link = document.createElement('a');
    link.href = '/' + (choice[1] ? '?' + choice[1] : '');
    link.textContent = choice[0];
    if (choice[1] === query) link.setAttribute('aria-current', 'page');
    item.append(link);
    list.append(item);
  });

  document.getElementById('reset').addEventListener('click', function () {
    fetch('/__demo/reset', { method: 'POST' }).then(function () {
      frame.src = frame.src;
      refresh();
    });
  });

  var activity = document.getElementById('activity');
  function refresh() {
    fetch('/__demo/activity')
      .then(function (response) {
        return response.json();
      })
      .then(function (entries) {
        if (!entries.length) return;
        activity.replaceChildren.apply(
          activity,
          entries.map(function (entry) {
            var item = document.createElement('li');
            item.textContent = entry.line;
            return item;
          })
        );
      });
  }
  refresh();
  window.setInterval(refresh, 3000);
})();
