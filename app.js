(() => {
  const RALLY_LOAD_SECONDS = 5 * 60;
  const $ = (selector, root = document) => root.querySelector(selector);

  function parseDuration(value) {
	const seconds = Number(String(value).trim());
  	return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
  }

  function durationLabel(seconds) {
    return String(seconds);
  }

  function utcLabel(date) {
    return `${date.toLocaleTimeString("en-GB", { timeZone: "UTC", hour12: false })} UTC`;
  }

  function getJson(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      return value ? JSON.parse(value) : fallback;
    } catch {
      return fallback;
    }
  }

  function setJson(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function makeStatus() {
    const node = $("[data-status]");
    let timer;
    return (message, type = "success") => {
      if (!node) return;
      window.clearTimeout(timer);
      node.textContent = message;
      node.className = `status-message${type === "success" ? "" : ` ${type}`}`;
      if (message) timer = window.setTimeout(() => { node.textContent = ""; }, 3200);
    };
  }

  async function copyText(text, status) {
    if (!text) {
      status("There are no calls to copy yet.", "warning");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.append(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    }
    status("Calls copied to your clipboard.");
  }

  function startClock() {
    const clocks = document.querySelectorAll("[data-clock]");
    const update = () => clocks.forEach((clock) => { clock.textContent = utcLabel(new Date()); });
    update();
    window.setInterval(update, 1000);
  }

  function presetManager(prefix, storageKey, onChange) {
    const list = $(`#${prefix}-preset-list`);
    const form = $(`#${prefix}-preset-form`);
    const name = $(`#${prefix}-preset-name`);
    const march = $(`#${prefix}-preset-march`);
    const edit = $(`#${prefix}-edit-preset`);
    const remove = $(`#${prefix}-delete-preset`);
    const count = $(`#${prefix}-preset-count`);
    let presets = getJson(storageKey, []);

    function render() {
      list.innerHTML = "";
      presets.forEach((preset, index) => {
        const option = new Option(`${preset.name} — ${preset.march}`, index);
        list.add(option);
      });
      count.textContent = presets.length;
    }

    function selectedIndex() {
      return list.value === "" ? -1 : Number(list.value);
    }

    function save() {
      setJson(storageKey, presets);
      render();
      onChange?.(presets);
    }

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (parseDuration(march.value) === null) {
        onChange?.(presets, "Enter march time only in Seconds (for example, 180 for 3 minutes).", "error");
        return;
      }
      presets.push({ name: name.value.trim(), march: march.value.trim() });
      save();
      form.reset();
      onChange?.(presets, "Preset saved.");
    });

    edit.addEventListener("click", () => {
      const index = selectedIndex();
      if (index < 0) {
        onChange?.(presets, "Select a saved preset to edit it.", "warning");
        return;
      }
      name.value = presets[index].name;
      march.value = presets[index].march;
      presets.splice(index, 1);
      save();
      name.focus();
      onChange?.(presets, "Preset loaded for editing. Save it when finished.", "warning");
    });

    remove.addEventListener("click", () => {
      const index = selectedIndex();
      if (index < 0) {
        onChange?.(presets, "Select a saved preset to delete it.", "warning");
        return;
      }
      presets.splice(index, 1);
      save();
      onChange?.(presets, "Preset deleted.", "warning");
    });

    list.addEventListener("dblclick", () => onChange?.(presets, "use"));
    render();
    return { getPresets: () => presets, getSelected: () => presets[selectedIndex()], list };
  }

  function calculateRally(players, delay) {
    if (!players.length) return { players: [], impact: null };
    const now = new Date();
    const totals = players.map((player) => ({ ...player, total: RALLY_LOAD_SECONDS + player.marchSeconds }));
    const maxTotal = Math.max(...totals.map((player) => player.total));
    let impact = new Date(now.getTime() + maxTotal * 1000);
    let calls = totals.map((player) => ({ ...player, call: new Date(impact.getTime() - player.total * 1000) }));
    const earliestAllowed = new Date(now.getTime() + delay * 1000);
    const firstCall = new Date(Math.min(...calls.map((player) => player.call.getTime())));
    if (firstCall < earliestAllowed) {
      const shift = earliestAllowed.getTime() - firstCall.getTime();
      impact = new Date(impact.getTime() + shift);
      calls = calls.map((player) => ({ ...player, call: new Date(player.call.getTime() + shift) }));
    }
    calls.sort((a, b) => a.call - b.call);
    return { players: calls, impact };
  }

  function initSingleRally() {
    const status = makeStatus();
    let players = [];
    let calculation = null;
    const table = $("#rally-player-table");
    const impact = $("[data-impact]");
    const prep = $("#rally-prep");

    function displayPlayers() {
      const listedPlayers = calculation?.players || players;
      table.innerHTML = "";
      if (!listedPlayers.length) {
        table.innerHTML = '<tr class="empty-row"><td colspan="4">Add a saved player to begin setting calls.</td></tr>';
        return;
      }
      listedPlayers.forEach((player) => {
        const row = document.createElement("tr");
        row.innerHTML = `
          <td>${escapeHtml(player.name)}</td>
          <td>${durationLabel(player.marchSeconds)}</td>
          <td>${player.call ? utcLabel(player.call) : "—"}</td>
          <td><button class="table-remove" type="button" data-remove-player="${escapeHtml(player.id)}">Remove</button></td>`;
        table.append(row);
      });
    }

    function resetCalculation() {
      calculation = null;
      impact.textContent = "--:--:-- UTC";
      displayPlayers();
    }

    const manager = presetManager("rally", "lupin-rally-presets", (_, message, type) => {
      if (message === "use") addSelectedPreset();
      else if (message) status(message, type);
    });

    function addSelectedPreset() {
      const preset = manager.getSelected();
      if (!preset) {
        status("Select a saved player first.", "warning");
        return;
      }
      players.push({ id: crypto.randomUUID(), name: preset.name, marchSeconds: parseDuration(preset.march) });
      resetCalculation();
      status(`${preset.name} added to this rally.`);
    }

    $("#rally-use-preset").addEventListener("click", addSelectedPreset);
    $("#rally-calculate").addEventListener("click", () => {
      if (players.length < 2) {
        status("Add at least two players before calculating calls.", "warning");
        return;
      }
      const delay = Math.max(0, Number(prep.value) || 0);
      calculation = calculateRally(players, delay);
      impact.textContent = utcLabel(calculation.impact);
      displayPlayers();
      status("Call schedule calculated.");
    });
    $("#rally-copy").addEventListener("click", () => copyText(
      calculation?.players.map((player) => `${player.name} -> ${utcLabel(player.call)}`).join("\n"), status));
    table.addEventListener("click", (event) => {
      const id = event.target.dataset.removePlayer;
      if (!id) return;
      players = players.filter((player) => player.id !== id);
      resetCalculation();
      status("Player removed.", "warning");
    });
  }

  function initMultiRally() {
    const status = makeStatus();
    const grid = $("#multi-rally-grid");
    const rallyChoice = $("#multi-rally-choice");
    let rallies = [{ players: [], delay: 30 }, { players: [], delay: 30 }, { players: [], delay: 30 }];
    let calculations = [null, null, null];

    const manager = presetManager("multi", "lupin-rally-presets", (_, message, type) => {
      if (message === "use") addSelectedPreset();
      else if (message) status(message, type);
    });

    function render() {
      grid.innerHTML = "";
      rallies.forEach((rally, index) => {
        const calculated = calculations[index];
        const items = calculated?.players || rally.players;
        const card = document.createElement("article");
        card.className = "rally-card";
        const itemMarkup = items.length
          ? items.map((player) => `
            <li>
              <span><strong>${escapeHtml(player.name)}</strong>${player.call ? `<span class="call">${utcLabel(player.call)}</span>` : `${durationLabel(player.marchSeconds)}`}</span>
              <button class="remove-player" type="button" data-rally="${index}" data-player="${escapeHtml(player.id)}" aria-label="Remove ${escapeHtml(player.name)}">×</button>
            </li>`).join("")
          : '<li class="empty-card">Add players from the library.</li>';
        card.innerHTML = `
          <div class="card-top">
            <h3>Rally ${index + 1}</h3>
            <label class="delay-control">Delay <input data-delay="${index}" type="number" min="0" value="${rally.delay}" /> sec</label>
          </div>
          <ul>${itemMarkup}</ul>
          <p class="impact-line">Expected impact<strong>${calculated?.impact ? utcLabel(calculated.impact) : "—"}</strong></p>`;
        grid.append(card);
      });
    }

    function addSelectedPreset() {
      const preset = manager.getSelected();
      if (!preset) {
        status("Select a saved player first.", "warning");
        return;
      }
      const index = Number(rallyChoice.value);
      if (rallies[index].players.some((player) => player.name === preset.name)) {
        status(`${preset.name} is already in Rally ${index + 1}.`, "warning");
        return;
      }
      rallies[index].players.push({ id: crypto.randomUUID(), name: preset.name, marchSeconds: parseDuration(preset.march) });
      calculations[index] = null;
      render();
      status(`${preset.name} added to Rally ${index + 1}.`);
    }

    $("#multi-use-preset").addEventListener("click", addSelectedPreset);
    $("#multi-calculate").addEventListener("click", () => {
      if (!rallies.some((rally) => rally.players.length)) {
        status("Add players to at least one rally first.", "warning");
        return;
      }
      calculations = rallies.map((rally) => calculateRally(rally.players, rally.delay));
      render();
      status("All rally schedules calculated.");
    });
    $("#multi-copy").addEventListener("click", () => {
      const lines = calculations.flatMap((calculation, index) => calculation?.players.map(
        (player) => `[R${index + 1}] ${player.name} -> ${utcLabel(player.call)}`) || []);
      copyText(lines.join("\n"), status);
    });
    grid.addEventListener("input", (event) => {
      const index = event.target.dataset.delay;
      if (index === undefined) return;
      rallies[Number(index)].delay = Math.max(0, Number(event.target.value) || 0);
      calculations[Number(index)] = null;
    });
    grid.addEventListener("click", (event) => {
      const index = event.target.dataset.rally;
      const playerId = event.target.dataset.player;
      if (index === undefined || !playerId) return;
      rallies[Number(index)].players = rallies[Number(index)].players.filter((player) => player.id !== playerId);
      calculations[Number(index)] = null;
      render();
      status("Player removed.", "warning");
    });
    render();
  }

  function initReinforcements() {
    const status = makeStatus();
    let lockedTime = null;
    let enemyTime = null;
    let reinforcements = [];
    let countdownTimers = [];
    let countdownAudioArmed = false;
    const lockedLabel = $("[data-locked-time]");
    const enemyLabel = $("[data-enemy-time]");
    const table = $("#reinforcement-table");
    const countdownAudio = $("#reinforcement-countdown");

    const manager = presetManager("reinforcement", "lupin-reinforcement-presets", (_, message, type) => {
      if (message === "use") addSelectedPreset();
      else if (message) status(message, type);
    });

    const enemyManager = presetManager("enemy", "lupin-enemy-march-presets", (_, message, type) => {
      if (message === "use") useSelectedEnemyMarch();
      else if (message) status(message, type);
    });
    enemyManager.list.addEventListener("change", useSelectedEnemyMarch);

    function render() {
      table.innerHTML = "";
      if (!reinforcements.length) {
        table.innerHTML = '<tr class="empty-row"><td colspan="3">Lock a reference time, then add reinforcements.</td></tr>';
        return;
      }
      reinforcements.forEach((player) => {
        const sendTime = enemyTime ? new Date(enemyTime.getTime() - player.marchSeconds * 1000) : null;
        const row = document.createElement("tr");
        row.innerHTML = `
          <td><span class="table-player">${escapeHtml(player.name)}</span><button class="table-remove" type="button" data-remove-reinforcement="${escapeHtml(player.id)}" aria-label="Remove ${escapeHtml(player.name)}">×</button></td>
          <td>${durationLabel(player.marchSeconds)}</td>
          <td class="send-time">${sendTime ? utcLabel(sendTime) : "—"}</td>`;
        table.append(row);
      });
    }

    function clearCountdowns() {
      countdownTimers.forEach((timer) => window.clearTimeout(timer));
      countdownTimers = [];
      if (countdownAudio) {
        countdownAudio.pause();
        countdownAudio.currentTime = 0;
      }
    }

    function armCountdownAudio() {
      if (!countdownAudio || countdownAudioArmed) return;
      countdownAudio.muted = true;
      const attempt = countdownAudio.play();
      if (!attempt) return;
      attempt.then(() => {
        countdownAudio.pause();
        countdownAudio.currentTime = 0;
        countdownAudio.muted = false;
        countdownAudioArmed = true;
      }).catch(() => {
        countdownAudio.muted = false;
      });
    }

    function playCountdown() {
      if (!countdownAudio) return;
      countdownAudio.pause();
      countdownAudio.currentTime = 0;
      countdownAudio.play().catch(() => {
        status("Countdown audio is blocked. Click Calculate enemy once to enable it.", "warning");
      });
    }

    function scheduleCountdowns() {
      clearCountdowns();
      if (!enemyTime || !reinforcements.length) return;
      const now = Date.now();
      const sendTimes = [...new Set(reinforcements.map((player) => (
        enemyTime.getTime() - player.marchSeconds * 1000
      )))];

      sendTimes.forEach((sendAt) => {
        const countdownStartsAt = sendAt - 10_000;
        if (countdownStartsAt <= now) return;
        countdownTimers.push(window.setTimeout(playCountdown, countdownStartsAt - now));
      });
    }

    function addSelectedPreset() {
      if (!enemyTime) {
        status("Lock a time and calculate the enemy landing before adding reinforcements.", "warning");
        return;
      }
      const preset = manager.getSelected();
      if (!preset) {
        status("Select a saved reinforcer first.", "warning");
        return;
      }
      reinforcements.push({ id: crypto.randomUUID(), name: preset.name, marchSeconds: parseDuration(preset.march) });
      render();
      scheduleCountdowns();
      status(`${preset.name} added to the reinforcement schedule.`);
    }

    function useSelectedEnemyMarch() {
      const preset = enemyManager.getSelected();
      if (!preset) {
        status("Select a saved enemy march first.", "warning");
        return;
      }
      $("#reinforcement-enemy").value = preset.march;
      status(`${preset.name} selected. Enter the movement start time, then calculate.`);
    }

    $("#reinforcement-lock").addEventListener("click", () => {
      lockedTime = new Date();
      lockedLabel.textContent = utcLabel(lockedTime);
      status("Reference time locked.");
    });
    $("#reinforcement-unlock").addEventListener("click", () => {
      lockedTime = null;
      enemyTime = null;
      clearCountdowns();
      lockedLabel.textContent = "Not locked";
      enemyLabel.textContent = "--:--:-- UTC";
      render();
      status("Reference time unlocked. Enemy calculation cleared.", "warning");
    });
    $("#reinforcement-calculate-enemy").addEventListener("click", () => {
      if (!lockedTime) {
        status("Lock the current time before calculating the enemy landing.", "warning");
        return;
      }
      const start = parseDuration($("#reinforcement-start").value);
      const enemy = parseDuration($("#reinforcement-enemy").value);
      if (start === null || enemy === null) {
        status("Enter both movement times in MM:SS format.", "error");
        return;
      }
      enemyTime = new Date(lockedTime.getTime() + (start + enemy) * 1000);
      enemyLabel.textContent = utcLabel(enemyTime);
      render();
      armCountdownAudio();
      scheduleCountdowns();
      status("Enemy landing calculated.");
    });
    $("#reinforcement-use-preset").addEventListener("click", addSelectedPreset);
    $("#enemy-use-preset").addEventListener("click", useSelectedEnemyMarch);
    $("#reinforcement-copy").addEventListener("click", () => copyText(
      reinforcements.map((player) => {
        const sendTime = enemyTime ? new Date(enemyTime.getTime() - player.marchSeconds * 1000) : null;
        return sendTime ? `${player.name} → ${utcLabel(sendTime)}` : "";
      }).filter(Boolean).join("\n"), status));
    table.addEventListener("click", (event) => {
      const id = event.target.dataset.removeReinforcement;
      if (!id) return;
      reinforcements = reinforcements.filter((player) => player.id !== id);
      render();
      scheduleCountdowns();
      status("Reinforcement removed.", "warning");
    });
    render();
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>'"]/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"
    }[character]));
  }

  startClock();
  const page = document.body.dataset.page;
  if (page === "rally") initSingleRally();
  if (page === "multi-rally") initMultiRally();
  if (page === "reinforcements") initReinforcements();
})();
