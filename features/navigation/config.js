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
    { id: "family-schedules", label: "家族予定", note: "学校・部活などの予定", icon: "📅", view: "family-schedules", home: true, menu: true, section: "毎日のこと" },
    { id: "match-videos", label: "試合動画", note: "大会・試合ごとにYouTubeを開く", icon: "▶", view: "match-videos", home: true, menu: true, section: "毎日のこと" },
    { id: "shopping", label: "買い物リスト", note: "家族LINEと共有", icon: "🛒", view: "shopping", home: true, menu: true, section: "毎日のこと" },
    { id: "inbox", label: "Inbox", note: "保存した項目", icon: "📥", view: "inbox", menu: true, section: "毎日のこと" },
    { id: "notifications", label: "通知", icon: "🔔", view: "notifications", menu: true, section: "毎日のこと" },
    { id: "infection", label: "感染症ウォッチ", note: "川崎市の感染症情報", icon: "🦠", href: infectionWatchUrl.toString(), external: true, home: true, menu: true, section: "地域の情報" },
    { id: "bus", label: "バス", note: "バスの情報", icon: "🚌", view: "bus", home: true, menu: true, section: "地域の情報" },
    { id: "nurse", label: "ナースおかん", note: "健康記録", icon: "🌿", view: "nurse-okan", home: true, menu: true, section: "暮らし" },
    { id: "family-health", label: "健康", note: "家族の薬・検査の記録", icon: "💊", view: "family-health", home: true, menu: true, section: "暮らし" },
    { id: "popio", label: "ぽぴお", note: "ペットの健康", icon: "🐶", view: "popio-health", home: true, menu: true, section: "暮らし" },
    { id: "ecocute", label: "エコキュート", icon: "♨️", href: ecoCuteMonitorUrl, external: true, menu: true, section: "暮らし" },
    { id: "cashflow", label: "キャッシュフロー", icon: "💰", href: cashflowDashboardUrl, external: true, menu: true, section: "暮らし" },
    { id: "daily-study", label: "今日の学習", note: "化学・科学・公共の3問", icon: "✏️", view: "daily-study", home: true, menu: true, section: "毎日のこと" },
    { id: "study-sapuri", label: "スタサプ学習", note: "学習の記録", icon: "📘", view: "study-sapuri", adminOnly: true, menu: true, section: "暮らし" },
    { id: "kaz-os", label: "Kaz OS", note: "やること・予定・確認", icon: "▦", view: "kaz-os", page: "today", menu: true, section: "やること・確認" },
    { id: "memo", label: "ぱるるメモ", note: "思いついたことを残す", icon: "📝", view: "home", capability: "memo.self.create", openMemo: true, menu: true, section: "その他" },
    { id: "settings", label: "設定", icon: "⚙️", view: "settings", menu: true, section: "その他" },
    { id: "member-access", label: "家族の利用権限", icon: "🔑", view: "member-access", adminOnly: true, menu: true, section: "その他" },
    { id: "location-history", label: "訪問履歴", icon: "📍", view: "location-history", adminOnly: true, menu: true, section: "その他" },
  ]);

  function makeButton(item, className) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.dataset.navigationId = item.id;
    button.dataset.targetView = item.view;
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
    if (item.note && className === "home-feature-item") {
      const note = document.createElement("span");
      note.className = "navigation-item-note";
      note.textContent = item.note;
      button.append(note);
    }
    return button;
  }

  function renderMenu() {
    const launcher = document.getElementById("homeFeatureLauncher");
    const menu = document.getElementById("drawerFeatureMenu");
    if (!launcher || !menu) return;

    items.filter(item => item.home).forEach(item => {
      if (item.external) {
        const link = document.createElement("a");
        link.className = "home-feature-item is-external";
        link.dataset.navigationId = item.id;
        link.dataset.visibilityView = "home";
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
        const note = document.createElement("span");
        note.className = "navigation-item-note";
        note.textContent = item.note;
        link.append(icon, label, note);
        launcher.append(link);
      } else {
        const button = makeButton(item, "home-feature-item");
        button.addEventListener("click", () => {
          document.dispatchEvent(new CustomEvent("paruru:view-request", {
            detail: { viewName: item.view, anchorId: item.anchor || "", openMemo: Boolean(item.openMemo), navigationId: item.id },
          }));
        });
        launcher.append(button);
      }
    });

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
        link.dataset.visibilityView = "home";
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
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", renderMenu, { once: true });
  else renderMenu();
})(globalThis);
