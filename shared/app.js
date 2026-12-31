/*
 * The menu page of the four apps. <body data-app> says which one this is: a tool
 * folder, or "all" for every folder. The list of tools comes from /index.html.
 */
(function () {
  function byId(id) {
    return document.getElementById(id);
  }

  var APP = document.body.dataset.app;
  var APP_PATH = "/" + APP + "/";
  var IS_OVERALL = APP === "all";

  // Storage can be blocked: the menu still works, it just won't remember.
  function readSetting(key) {
    try {
      return localStorage.getItem(key);
    } catch (error) {
      return null;
    }
  }
  function writeSetting(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch (error) {
      // Lasts until the page is closed.
    }
  }

  // ==================== THEME ====================
  var THEME_STORAGE_KEY = "nomdetom-theme-mode";
  var themeButton = byId("toggle-theme-btn");
  var darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
  var themeMode = "auto";

  function applyThemeMode(mode) {
    themeMode = mode === "light" || mode === "dark" ? mode : "auto";
    var dark = themeMode === "auto" ? darkQuery.matches : themeMode === "dark";
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    document.querySelectorAll('meta[name="theme-color"]').forEach(function (meta) {
      meta.content = dark ? "#111713" : "#f7f7f2";
    });
    themeButton.textContent =
      "Theme: " + themeMode.charAt(0).toUpperCase() + themeMode.slice(1);
    themeButton.setAttribute(
      "aria-label",
      "Theme mode " + themeMode + ". Activate to switch mode.",
    );
  }
  themeButton.addEventListener("click", function () {
    applyThemeMode({ light: "dark", dark: "auto", auto: "light" }[themeMode]);
    writeSetting(THEME_STORAGE_KEY, themeMode);
  });
  darkQuery.addEventListener("change", function () {
    applyThemeMode(themeMode);
  });

  // ==================== TOOL LIST ====================
  // The website's index is the only list of tools, so nothing is kept up twice.
  var PINS_STORAGE_KEY = "nomdetom-app-pins"; // shared by the apps
  var groups = []; // [{ name, tools: [{ name, path, file, needs, words }] }]
  var pins = readPins();

  function readPins() {
    try {
      var list = JSON.parse(readSetting(PINS_STORAGE_KEY));
      return Array.isArray(list) ? list : [];
    } catch (error) {
      return [];
    }
  }

  function readIndex(html) {
    var page = new DOMParser().parseFromString(html, "text/html");
    var found = [];
    var keywords = {};
    try {
      keywords = JSON.parse(page.getElementById("tool-keywords").textContent);
    } catch (error) {
      // Search still has the names to go on.
    }
    page.querySelectorAll("main a[href]").forEach(function (link) {
      var path = link.getAttribute("href");
      var parts = path.match(/^([a-z]+)\/([\w-]+\.html)$/);
      var box = link.closest("[data-app-group]");
      // Without a group it's on the website only, such as a reference page.
      if (!parts || !box || (!IS_OVERALL && parts[1] !== APP)) return;
      var name = box.dataset.appGroup;
      var group = found.find(function (g) { return g.name === name; });
      if (!group) {
        group = { name: name, tools: [] };
        found.push(group);
      }
      group.tools.push({
        name: link.textContent.trim().replace(/\s+/g, " "),
        path: path,
        file: parts[2],
        // Other files the tool can't work without
        needs: (link.dataset.needs || "").split(" ").filter(Boolean),
        words: splitWords([link.textContent, link.title, name, keywords[path] || ""].join(" ")),
      });
    });
    found.forEach(function (group) {
      group.tools.sort(function (a, b) { return a.name.localeCompare(b.name); });
    });
    return found;
  }

  function allTools() {
    return groups.flatMap(function (group) { return group.tools; });
  }

  // ==================== SEARCH ====================
  var SMALL_WORDS = ("a an and are at can do does for from get how i in is it long me my of on or " +
    "the this to use what which will with").split(" ");

  function splitWords(text) {
    return text.toLowerCase().replace(/['’]|\b(i)\/(?=q\b)/g, "$1").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  }

  // How many of the wanted words a tool has. The start of a word is enough.
  function countMatches(tool, wanted) {
    return wanted.filter(function (word) {
      var single = word.length > 3 ? word.replace(/s$/, "") : word;
      return tool.words.some(function (has) { return has.startsWith(single); });
    }).length;
  }

  function searchTools(text) {
    var typed = splitWords(text);
    var wanted = typed.filter(function (word) { return SMALL_WORDS.indexOf(word) < 0; });
    if (!wanted.length) wanted = typed;
    var scored = allTools().map(function (tool) {
      return { tool: tool, score: countMatches(tool, wanted) };
    });
    var best = Math.max.apply(null, scored.map(function (s) { return s.score; }));
    return {
      exact: best === wanted.length,
      tools: best > 0
        ? scored.filter(function (s) { return s.score === best; })
            .map(function (s) { return s.tool; })
        : [],
    };
  }

  // ==================== MENU ====================
  // The overall app's worker shows the tools inside its own folder, so that they
  // open in the app. Until it's running, link to the real page.
  function linkTo(tool) {
    var worker = "serviceWorker" in navigator && navigator.serviceWorker.controller;
    var inApp = !IS_OVERALL || (worker && new URL(worker.scriptURL).pathname === APP_PATH + "sw.js");
    return inApp ? APP_PATH + (IS_OVERALL ? tool.path : tool.file) : "/" + tool.path;
  }

  function addGroup(name, tools) {
    if (!tools.length) return;
    var heading = document.createElement("h2");
    heading.textContent = name;
    var list = document.createElement("ul");
    list.className = "tiles";
    tools.forEach(function (tool) {
      var tile = document.createElement("li");
      tile.className = "tile";
      var link = document.createElement("a");
      link.href = linkTo(tool);
      link.textContent = tool.name;
      var pinned = pins.indexOf(tool.file) >= 0;
      var pin = document.createElement("button");
      pin.type = "button";
      pin.className = "pin";
      pin.dataset.file = tool.file;
      pin.textContent = pinned ? "★" : "☆";
      pin.setAttribute("aria-pressed", String(pinned));
      pin.setAttribute("aria-label", "Pin " + tool.name);
      tile.append(link, pin);
      list.appendChild(tile);
    });
    byId("menu").append(heading, list);
  }

  function showMenu() {
    byId("menu").replaceChildren();
    byId("menu-message").textContent = location.search === "?not-saved"
      ? "That tool isn't saved on this device, and there's no connection."
      : "";
    if (splitWords(byId("search").value).length) {
      var result = searchTools(byId("search").value);
      addGroup(result.exact ? "Found" : "Closest matches", result.tools);
      byId("menu-message").textContent = result.tools.length ? "" : "No tool matches that.";
      return;
    }
    var pinned = pins.map(function (file) {
      return allTools().find(function (tool) { return tool.file === file; });
    }).filter(Boolean);
    addGroup("Pinned", pinned);
    groups.forEach(function (group) {
      // The page's own heading already names a single group.
      addGroup(IS_OVERALL ? group.name : pinned.length ? "Other tools" : "Tools", group.tools.filter(function (tool) {
        return pins.indexOf(tool.file) < 0;
      }));
    });
  }

  byId("menu").addEventListener("click", function (event) {
    var pin = event.target.closest(".pin");
    if (!pin) return;
    var at = pins.indexOf(pin.dataset.file);
    if (at >= 0) pins.splice(at, 1);
    else pins.push(pin.dataset.file);
    writeSetting(PINS_STORAGE_KEY, JSON.stringify(pins));
    showMenu();
    // The tile has moved, so keep the keyboard on it if it's still there.
    var moved = byId("menu").querySelector('[data-file="' + pin.dataset.file + '"]');
    if (moved) moved.focus();
  });
  byId("search").addEventListener("input", showMenu);
  byId("search").addEventListener("keydown", function (event) {
    var first = byId("menu").querySelector("a");
    if (event.key === "Enter" && byId("search").value && first) first.click();
  });

  // ==================== OFFLINE COPY ====================
  // Saved when asked for, or when first opened as an installed app: an app that
  // needs a connection isn't much of one. Once removed, it stays so.
  // This decides what is saved. app-worker.js serves it.
  var REMOVED_STORAGE_KEY = "nomdetom-offline-removed-" + APP;
  var CACHE_NAME = "nomdetom-app-" + APP; // also in app-worker.js
  var APP_FILES = ["index.html", "manifest.webmanifest", "icon-192.png", "icon-512.png"]
    .map(function (file) { return APP_PATH + file; })
    .concat("/index.html", "/directory-override.css", "/shared/app.css", "/shared/app.js");
  var canSave = "serviceWorker" in navigator && "caches" in window;
  var saved = false;
  var removed = false; // in case the setting can't be stored

  function isRemoved() {
    return removed || readSetting(REMOVED_STORAGE_KEY) !== null;
  }
  function setRemoved(value) {
    removed = value;
    writeSetting(REMOVED_STORAGE_KEY, value ? "yes" : null);
  }

  // If a removal can't be remembered, the app mustn't save by itself: it would
  // bring the copy back each time it's opened.
  function canRemember() {
    var key = "nomdetom-storage-test";
    writeSetting(key, "yes");
    var works = readSetting(key) === "yes";
    writeSetting(key, null);
    return works;
  }

  function isApp() {
    return navigator.standalone === true || window.matchMedia(
      "(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)",
    ).matches;
  }

  function showOffline(isSaved, message) {
    saved = isSaved;
    var button = byId("offline-btn");
    button.hidden = !canSave;
    button.disabled = false;
    button.textContent = isSaved ? "Remove offline copy" : "Save for offline";
    byId("offline-status").textContent = message;
  }

  // Makes the saved files match the list of tools. Returns the paths it couldn't get.
  async function matchSavedFiles() {
    var wanted = Array.from(new Set(APP_FILES.concat(allTools().flatMap(function (tool) {
      return [tool.path].concat(tool.needs).map(function (path) { return "/" + path; });
    }))));
    var cache = await caches.open(CACHE_NAME);
    var have = (await cache.keys()).map(function (request) {
      return new URL(request.url).pathname;
    });
    await Promise.all(have.filter(function (path) {
      return wanted.indexOf(path) < 0;
    }).map(function (path) {
      return cache.delete(path);
    }));
    var missing = wanted.filter(function (path) { return have.indexOf(path) < 0; });
    var results = await Promise.allSettled(missing.map(function (path) {
      return cache.add(new Request(path, { cache: "reload" }));
    }));
    return missing.filter(function (path, i) { return results[i].status === "rejected"; });
  }

  // One at a time, so quick changes don't trip over each other.
  var saving = Promise.resolve();
  function updateSaved() {
    saving = saving.then(async function () {
      // Here or in another tab, while this was waiting its turn.
      if (isRemoved()) {
        showOffline(false, "Removed. The tools now need a connection.");
        return;
      }
      var missing = await matchSavedFiles();
      if (isRemoved()) {
        // Another tab removed the copy during that, so don't leave it back in place.
        await caches.delete(CACHE_NAME);
        showOffline(false, "Removed. The tools now need a connection.");
        return;
      }
      if (missing.some(function (path) { return APP_FILES.indexOf(path) >= 0; })) {
        throw new Error("the menu isn't saved");
      }
      var count = allTools().length;
      var lost = allTools().filter(function (tool) {
        return [tool.path].concat(tool.needs).some(function (path) {
          return missing.indexOf("/" + path) >= 0;
        });
      }).length;
      if (lost === count) throw new Error("no tools were saved");
      var page = await caches.match("/index.html", { cacheName: CACHE_NAME });
      var date = page && new Date(page.headers.get("date"));
      showOffline(
        true,
        lost
          ? count - lost + " of " + count +
              " tools saved. Reopen this with a connection to save the rest."
          : count + " tools saved for use without a connection." +
              (date && !isNaN(date)
                ? " Last checked " + date.toLocaleDateString(undefined, {
                    day: "numeric", month: "long",
                  }) + "."
                : ""),
      );
    }).catch(function () {
      showOffline(false, "The tools couldn't all be saved. Check your connection and free space, then try again.");
    });
    return saving;
  }

  // This app's own worker. The browser may offer one for the whole site instead,
  // left from the single app that came before.
  async function findWorker() {
    var registration = await navigator.serviceWorker.getRegistration(APP_PATH);
    return registration && new URL(registration.scope).pathname === APP_PATH
      ? registration
      : null;
  }

  async function startWorker() {
    // Once it's running, the browser looks for updates by itself.
    var registration = await findWorker();
    if (registration && registration.active) return;
    registration = await navigator.serviceWorker.register("sw.js");
    var worker = registration.installing || registration.waiting || registration.active;
    await new Promise(function (resolve, reject) {
      function check() {
        if (worker.state === "activated") resolve();
        if (worker.state === "redundant") reject(new Error("the worker didn't start"));
      }
      worker.addEventListener("statechange", check);
      check();
    });
  }

  async function saveOffline() {
    byId("offline-btn").disabled = true;
    byId("offline-status").textContent = "Saving your tools…";
    await startWorker();
    // Ask the browser not to clear it when space runs low.
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(function () {});
    }
    await updateSaved();
  }

  // Takes its turn after any save that's running, so that can't bring it back.
  function removeOffline() {
    setRemoved(true);
    var removal = saving.then(async function () {
      await caches.delete(CACHE_NAME);
      // The overall app's worker stays: it keeps the tools inside the app.
      var registration = await findWorker();
      if (registration && !IS_OVERALL) await registration.unregister();
      showOffline(false, "Removed. The tools now need a connection.");
    });
    saving = removal.catch(function () {});
    return removal.catch(function (error) {
      setRemoved(false);
      throw error;
    });
  }

  byId("offline-btn").addEventListener("click", function () {
    var wasSaved = saved;
    byId("offline-btn").disabled = true;
    if (!wasSaved) setRemoved(false);
    (wasSaved ? removeOffline() : saveOffline()).catch(function () {
      showOffline(
        wasSaved,
        wasSaved
          ? "The offline copy couldn't be removed."
          : "That didn't work. Check your connection and try again.",
      );
    });
  });

  async function startOffline() {
    if (!canSave) {
      showOffline(false, "This browser can't save the tools for offline use here.");
      return;
    }
    try {
      var hasCopy = await caches.has(CACHE_NAME);
      // The app may have been closed partway through removing.
      if (isRemoved() && (hasCopy || (!IS_OVERALL && (await findWorker())))) await removeOffline();
      else if (hasCopy || (isApp() && !isRemoved() && canRemember())) await saveOffline();
      else {
        if (IS_OVERALL && isApp()) await startWorker();
        showOffline(false, "Save the tools to use them without a connection.");
      }
    } catch (error) {
      showOffline(false, "The tools couldn't be saved. Check your connection and try again.");
    }
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("controllerchange", showMenu);
  }

  // ==================== INSTALL ====================
  // Only some browsers offer this. The rest have it in their own menu.
  var installPrompt = null;
  window.addEventListener("beforeinstallprompt", function (event) {
    event.preventDefault();
    installPrompt = event;
    byId("install-btn").hidden = false;
  });
  byId("install-btn").addEventListener("click", function () {
    if (installPrompt) installPrompt.prompt();
    installPrompt = null; // it can only be used once
    byId("install-btn").hidden = true;
  });
  window.addEventListener("appinstalled", function () {
    byId("install-btn").hidden = true;
  });

  // ==================== SAVED SETTINGS ====================
  byId("clear-btn").addEventListener("click", function () {
    try {
      Object.keys(localStorage).filter(function (key) {
        return /^(nomdetom|rf-meter)-/.test(key) && !/^nomdetom-offline-removed-/.test(key);
      }).forEach(function (key) {
        localStorage.removeItem(key);
      });
    } catch (error) {
      // Nothing could have been saved.
    }
    pins = [];
    applyThemeMode("auto");
    showMenu();
    byId("settings-status").textContent = "Saved settings cleared.";
  });

  // ==================== OTHER TABS AND APPS ====================
  window.addEventListener("storage", function (event) {
    if (event.key === null || event.key === PINS_STORAGE_KEY) {
      pins = readPins();
      showMenu();
    }
    // The other tab does the saving. This only needs to notice a removal.
    if (event.key === REMOVED_STORAGE_KEY && isRemoved()) updateSaved();
  });

  // ==================== INITIALISATION ====================
  applyThemeMode(readSetting(THEME_STORAGE_KEY));
  fetch("/index.html").then(async function (response) {
    if (!response.ok) throw new Error("HTTP " + response.status);
    groups = readIndex(await response.text());
    showMenu();
    startOffline();
  }).catch(function () {
    byId("menu-message").textContent =
      "The tool list couldn't be loaded. Connect to the internet and reopen this page.";
  });
})();
