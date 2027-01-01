(function registerParuruNavigation(global) {
  "use strict";

  const infectionWatchUrl = new URL("https://kawasaki-infection-watch.pages.dev/");
  infectionWatchUrl.search = new URLSearchParams({
    disease: "influenza",
    ward: "宮前区",
    district: "宮前区:向丘地区",
  }).toString();
  const ecoCuteMonitorUrl = "https://docs.google.com/spreadsheets/d/1YtQ51e0sslKqxgoXnEU4--zz4UuYHkoZxYXASwfzavQ/edit#gid=1466702603";
  const cashflowDashboardUrl = "https://script.google.com/macros/s/AKfycbxOdedxLYb-uKHWbN5xPg-nSNq3jIGTYamfYbN_buBf3x12R4WCmqBw2h-DpqOSlmsG/exec";

  const items = Object.freeze([
    { id: "family-schedules", label: "家族予定", short: "予定", pinnable: true, note: "学校・部活などの予定", icon: "📅", view: "family-schedules", menu: true, section: "毎日のこと" },
    { id: "match-videos", label: "試合動画", short: "試合動画", pinnable: true, note: "大会・試合ごとにYouTubeを開く", icon: "▶", view: "match-videos", menu: true, section: "毎日のこと" },
    { id: "family-works", label: "家族の作品", short: "作品", pinnable: true, note: "家族がつくったクイズなど", icon: "🎨", view: "family-works", menu: true, section: "毎日のこと" },
    { id: "shopping", label: "買い物リスト", short: "買い物", pinnable: true, note: "家族LINEと共有", icon: "🛒", view: "shopping", menu: true, section: "毎日のこと" },
    { id: "inbox", label: "Inbox", short: "Inbox", pinnable: true, note: "保存した項目", icon: "📥", view: "inbox", menu: true, section: "毎日のこと" },
    { id: "notifications", label: "通知", short: "通知", pinnable: true, icon: "🔔", view: "notifications", menu: true, section: "毎日のこと" },
    { id: "study-reward", label: "スタサプごほうび", short: "ごほうび", pinnable: true, icon: "⭐", view: "study-reward", menu: true, section: "毎日のこと", authenticatedOnly: true, mergedInto: "study-sapuri" },
    { id: "infection", label: "感染症ウォッチ", short: "感染症", pinnable: true, note: "川崎市の感染症情報", icon: "🦠", href: infectionWatchUrl.toString(), external: true, menu: true, section: "地域の情報" },
    { id: "bus", label: "バス", short: "バス", pinnable: true, note: "バスの情報", icon: "🚌", view: "bus", menu: true, section: "地域の情報" },
    { id: "nurse", label: "ナースおかん", short: "おかん", pinnable: true, note: "健康記録", icon: "🌿", view: "nurse-okan", menu: true, section: "暮らし" },
    { id: "family-health", label: "健康", short: "健康", pinnable: true, note: "家族の薬・検査の記録", icon: "💊", view: "family-health", menu: true, section: "暮らし" },
    { id: "popio", label: "ぽぴお", short: "ぽぴお", pinnable: true, note: "ペットの健康", icon: "🐶", view: "popio-health", menu: true, section: "暮らし" },
    { id: "ecocute", label: "エコキュート", short: "給湯", pinnable: true, icon: "♨️", href: ecoCuteMonitorUrl, external: true, menu: true, section: "暮らし" },
    { id: "finance", label: "ファイナンス", short: "家計", pinnable: true, note: "家計・光熱費・学費・支出", icon: "📊", view: "finance", menu: true, section: "暮らし" },
    { id: "cashflow", label: "キャッシュフロー", short: "家計", pinnable: true, icon: "💰", href: cashflowDashboardUrl, external: true, visibilityView: "cashflow", menu: true, section: "暮らし" },
    { id: "daily-study", label: "今日の学習", short: "学習", pinnable: true, note: "化学・科学・公共の3問", icon: "✏️", view: "daily-study", menu: true, section: "毎日のこと" },
    { id: "study-sapuri", label: "スタサプ学習", short: "スタサプ", pinnable: true, note: "学習の記録", icon: "📘", view: "study-sapuri", adminOnly: true, menu: true, section: "暮らし" },
    { id: "kaz-os", label: "Kaz OS", short: "Kaz OS", pinnable: true, note: "やること・予定・確認", icon: "▦", view: "kaz-os", page: "today", menu: true, section: "やること・確認" },
    { id: "ai-routines", label: "AIの定期業務", short: "AI業務", pinnable: true, icon: "🗓️", view: "ai-routines", adminOnly: true, menu: true, section: "やること・確認" },
    { id: "memo", label: "ぱるるメモ", note: "思いついたことを残す", icon: "📝", view: "home", capability: "memo.self.create", openMemo: true, menu: true, section: "その他" },
    { id: "settings", label: "設定", short: "設定", pinnable: true, icon: "⚙️", view: "settings", menu: true, section: "その他" },
    { id: "member-access", label: "家族の利用権限", short: "権限", pinnable: true, icon: "🔑", view: "member-access", adminOnly: true, menu: true, section: "その他" },
    { id: "location-history", label: "訪問履歴", short: "訪問履歴", pinnable: true, icon: "📍", view: "location-history", adminOnly: true, menu: true, section: "その他" },
  ]);

  function makeButton(item, className) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.dataset.navigationId = item.id;
    button.dataset.targetView = item.view;
    if (item.authenticatedOnly) button.hidden = true;
    if (item.capability) button.dataset.requiredCapability = item.capability;
    if (item.adminOnly) {
      button.dataset.requiredRole = "admin";
      button.hidden = true;
    }
    if (item.anchor) button.dataset.homeAnchor = item.anchor;
    if (item.openMemo) {
      button.dataset.openHomeMemo = "true";
      button.setAttribute("aria-controls", "homeMemoQuick");
    }
    if (item.page) {
      button.dataset.kazPage = item.page;
      button.dataset.kazPageLaunch = "true";
      button.setAttribute("aria-label", `${item.label}を開く`);
    }
    const icon = document.createElement("span");
    icon.className = "navigation-item-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = item.icon;
    const label = document.createElement("span");
    label.className = "navigation-item-label";
    label.textContent = item.label;
    button.append(icon, label);
    return button;
  }

  function renderMenu() {
    const menu = document.getElementById("drawerFeatureMenu");
    if (!menu) return;

    let currentSection = null;
    let sectionNav = null;
    items.filter(item => item.menu).forEach(item => {
      if (item.section !== currentSection) {
        currentSection = item.section;
        if (currentSection) {
          const heading = document.createElement("h2");
          heading.className = "drawer-menu-section-title";
          heading.textContent = currentSection;
          menu.append(heading);
        }
        sectionNav = document.createElement("div");
        sectionNav.className = "drawer-menu-section";
        menu.append(sectionNav);
      }
      if (item.external) {
        const link = document.createElement("a");
        link.className = "drawer-menu-item is-external";
        link.dataset.navigationId = item.id;
        link.dataset.visibilityView = item.visibilityView || "home";
        link.href = item.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.setAttribute("aria-label", `${item.label}。外部サイトを開く`);
        const icon = document.createElement("span");
        icon.className = "navigation-item-icon";
        icon.setAttribute("aria-hidden", "true");
        icon.textContent = item.icon;
        const label = document.createElement("span");
        label.className = "navigation-item-label";
        label.textContent = item.label;
        link.append(icon, label);
        sectionNav.append(link);
      } else {
        sectionNav.append(makeButton(item, "drawer-menu-item"));
      }
    });
  }

  global.PALURU_NAVIGATION_CONFIG = items;
  global.PALURU_HOME_PIN_DEFAULTS = Object.freeze({
    existing: Object.freeze(["family-schedules", "match-videos", "shopping", "infection", "bus", "nurse", "family-health", "popio", "daily-study"]),
    new: Object.freeze(["family-schedules", "shopping", "bus"]),
    youngest_daughter: Object.freeze(["study-reward", "family-schedules", "shopping", "bus", "popio"]),
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", renderMenu, { once: true });
  else renderMenu();
})(globalThis);
