(function () {
  var query = location.search;
  document.getElementById('frame').src = '/splash.html' + query;

  var params = new URLSearchParams(query);
  var day = params.get('day') || new Date().toISOString().slice(0, 10);
  var date = new Date(day + 'T00:00:00Z');
  var number = Math.max(1, Math.round((date.getTime() - Date.UTC(2026, 10, 26)) / 86400000) + 1);
  var weekday = date.getUTCDay();
  var difficulty = weekday === 1 || weekday === 2 ? 'easy' : weekday === 3 || weekday === 4 ? 'medium' : 'hard';
  var label = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date);
  document.getElementById('title').textContent = 'Umbra Daily #' + number + ': ' + label + ' (' + difficulty + ')';
})();
