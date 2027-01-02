const GAS_WEB_APP_URL = "https://script.google.com/macros/s/AKfycbxSyWgosHRhERKpBrzoMLpdG5_2xe0mtThCkQDtucHyCODj6xbK00Nb9nSVk8Fqdmd5Eg/exec";

const APP_VERSION = "1.2.0";
const DEBUG = false;
const DEFAULT_PRIORITY = "";
const CHARACTER_BASE_PATH = "assets/character/paluru";
const assetUrl = (path) => `${path}?v=${globalThis.BUILD_ID}`;
const PROFILE_STORAGE_KEY = "paruru-mini-profile";
const AGENT_CHAT_SESSION_STORAGE_KEY = "paruru-mini-agent-chat-session-v1";
const PET_HEALTH_DASHBOARD_CACHE_STORAGE_KEY = "paruru-mini-pet-health-dashboard-popio-v1";
const NURSE_COMMENT_CACHE_STORAGE_KEY = "paluru:nurse-okan-comment:v1";
const PET_HEALTH_DASHBOARD_CACHE_SCHEMA_VERSION = "pet-health-1.0";
const PET_HEALTH_DASHBOARD_TIMEOUT_MS = 30000;
const FAMILY_INBOX_MAX_FILE_BYTES = 5 * 1024 * 1024;
const FAMILY_INBOX_ALLOWED_MEDIA_TYPES = new Set(["image/jpeg", "image/png", "application/pdf"]);
let familyInboxPendingClientRequestId = "";
let familyInboxReviews = [];
let activeFamilyInboxReview = null;
const PET_HEALTH_DASHBOARD_SAFE_ERROR_CODES = new Set([
  "PET_HEALTH_TIMEOUT",
  "PET_HEALTH_UNAVAILABLE",
  "INVALID_INPUT",
  "DATA_INTEGRITY_ERROR",
]);
const NOTIFICATION_CACHE_MS = 5000;
const NOTIFICATION_READ_TIMEOUT_MS = 60000;
const NOTIFICATION_DISPLAY_LIMIT = 5;
const TOKYO_TIME_ZONE = "Asia/Tokyo";
const DEFAULT_TOMORROW_SCHEDULE_START_TIME = "18:00";
const HOME_AGENT_QUESTION_PATTERNS = [
  /[？?]\s*$/,
  /教えて/,
  /なに|何/,
  /ある[？?]?/,
  /いる[？?]?/,
  /どう[？?]?/,
  /予定/,
  /給食/,
  /傘/,
  /持ち物/,
  /出発/,
  /暑い|寒い|蒸し|蒸す|温度|湿度|部屋/,
  /強めて|弱めて|除湿して|暖かくして|涼しくして|冷やして|温めて/,
  /自動制御|通常運転|一時停止/,
  /家の温度どう|家の中暑くない|部屋大丈夫|家の中どんな感じ/,
  /冷房効いとる|設定温度まで下がりそう|ちゃんと冷え|ぬるい/,
  /ちょっと暑い|少し暑い|ちょっと寒い|少し寒い|1度下げて|1度上げて|一度下げて|一度上げて/,];
const HOME_AGENT_MEMO_PRIORITY_PATTERNS = [
  /買う|購入|もらう|提出|送る|予約|登録|入れといて|入れて|メモ/,
  /^\s*\d{1,2}月\d{1,2}日/,
  /授業参観|面談|会議|歯医者|病院/,
];
const AGENT_CHAT_HOME_STATE_PATTERNS = [
  /暑い|寒い|蒸し|蒸す|温度|おんど|湿度|室温/,
  /家の温度どう|家の中暑くない|部屋大丈夫|家の中どんな感じ/,
  /冷房効いてる|冷房効いとる|設定温度まで下がりそう|ちゃんと冷え|ぬるい/,
];
const AGENT_CHAT_AIRCON_READ_PATTERNS = [
  /(?:エアコン|冷房|暖房).*(?:どうなって|状態|ついてる|ついとる|動いてる|動いとる|運転中|何度設定|設定温度|どのモード|モード|風量|効いてる|効いとる)/,
  /何度設定|設定温度|今どのモード|現在どのモード/,
  /自動制御.*(?:一時停止中|停止中|止まってる|止まっとる|どうなって|状態|動いてる|動いとる|通常運転中)/,
  /(?:一時停止中|停止中).*(?:自動制御)/,
];
const HOME_AGENT_AIRCON_COMMAND_PATTERNS = [
  /(?:エアコン|冷房|暖房).*(?:つけて|入れて|消して|止めて|切って|設定して|上げて|下げて|強くして|弱くして|強めて|弱めて)/,
  /(?:つけて|入れて|消して|止めて|切って).*(?:エアコン|冷房|暖房)/,
  /(?:1度|一度).*(?:下げて|上げて)/,
  /(?:除湿|冷房|暖房).*(?:にして|切り替えて)/,
  /風量.*(?:強く|弱く|上げて|下げて|して)/,
  /(?:リビング|居間|寝室|子ども部屋|子供部屋|書斎).*(?:温度|おんど).*(?:下げて|上げて)/,
  /自動制御.*(?:止めて|停止して|一時停止して|再開して|戻して|解除して)/,
  /通常運転.*(?:戻して|再開して)/,
];
const AGENT_AUTOMATION_CONTROL_PATTERNS = [
  /自動制御.*(?:止めて|停止して|一時停止して|再開して|戻して|解除して)/,
  /通常運転.*(?:戻して|再開して)/,
];
const LEGACY_HOME_AGENT_PRIORITY_PATTERNS = [
  /給食|傘|持ち物|出発/,
  /学校|授業|部活|登校|下校/,
];
const EXPLICIT_AGENT_MEMO_REQUEST_PATTERN = /(?:覚え(?:て|といて|ておいて)|メモ(?:して|しといて|っといて)|記録(?:して|しといて|っといて)|控え(?:て|といて)|保存(?:して|しといて)|残し(?:て|といて))\s*[。．.!！…]*$/;
const CALENDAR_WRITE_PATTERN = /(?:予定|スケジュール|カレンダー|予約|会議|面談|歯医者|病院).*(?:登録|追加|入れて|入れといて|作成|変更|移動|削除|キャンセル)|(?:登録|追加|作成|変更|移動|削除|キャンセル).*(?:予定|スケジュール|カレンダー)/;
const CALENDAR_IMPLICIT_WRITE_PATTERN = /(?:今日|明日|あした|明後日|あさって|\d{1,2}月\d{1,2}日)\s*\d{1,2}(?:時|:|：)\d{0,2}.*(?:歯医者|病院|会議|面談|予約|授業参観|予定)/;
const WEATHER_QUERY_PATTERN = /(?:外気温|外の(?:気温|天気)|天気|最高気温|最低気温|雨(?:降る|降り)|傘(?:いる|必要)|何度)/;
const CALENDAR_READ_TOPIC_PATTERN = /予定|スケジュール|カレンダー|何かある|忙しい|何時から/;
const CALENDAR_READ_CONTEXT_PATTERN = /今日|明日|今週|今後|これから|一週間|1週間|７日間?|7日間?|家族|みんな|全員|自分|私|父/;
const CALENDAR_NEXT_SEVEN_DAYS_PATTERN = /(?:これから|今後)?\s*(?:一週間|1週間|７日間?|7日間?)(?:の予定|のスケジュール)?/;
const HOME_INPUT_ACTIONS = Object.freeze({
  consult: Object.freeze({ label: "💬 相談する", sendingLabel: "💬 確認中…", hint: "確認・質問・操作" }),
  register: Object.freeze({ label: "📝 登録する", sendingLabel: "📝 登録中…", hint: "予定・タスク・メモ" }),
});
const HOME_INPUT_INTENTS = Object.freeze({ CONSULT_LIKELY: "CONSULT_LIKELY", REGISTER_LIKELY: "REGISTER_LIKELY", AMBIGUOUS: "AMBIGUOUS" });
const DEFAULT_PROFILE = {
  userId: "father",
  displayName: "父",
  calendarSuffix: "（父）",
  defaultCalendar: "family",
  selectedCalendarMemberKeys: ["father", "family"],
  includeUnknownCalendarEvents: false,
  tomorrowScheduleStartTime: DEFAULT_TOMORROW_SCHEDULE_START_TIME,
};

const PARURU_MESSAGES = {
  speech: {
    idle: "……メモしとく？",
    typing: "はいはい、聞いとるよ。",
    saving: "ちょっと待って。今まとめよる。",
    saved: "はいはい、預かったよ。",
    followup: "これ、もうひとつ聞いてええ？",
    calendarPrompt: "予定っぽいね。カレンダー入れる？",
    calendarSynced: "カレンダーに入れといたよ。",
    hasNotifications: "{{address}}、今日は気にしとくことあるよ。",
    noNotifications: "今日は急ぎなし。珍しいね、{{address}}。",
    error: "うまくいかんかった。もう一回だけ。",
    notificationOne: "{{address}}、ひとつ気にしといて。",
    notificationMany: (count) => `今日は${count}つあるよ。見といてな。`,
    homeAgent: "家の中、見てきたよ。",
  },
  state: {
    loading: "……ちょっと待って、{{address}}。",
    normal: "……メモしとく？",
    sending: "ちょっと待って。今まとめよる。",
    success: "はいはい、預かったよ。",
    empty: "{{address}}、何も書いてないよ。僕でも無理。",
    error: "うまくいかんかった。もう一回だけ試してみて。",
    inboxEmpty: "今日はまだ何も預かってないよ。珍しいね、{{address}}。",
    done: "直しといたよ。えらいえらい。",
    deleteConfirm: "ほんまに消す？ 後で泣いても知らんよ。",
    deleted: "消しといたよ。",
  },
  notification: {
    loadingLine: "ちょっと見てくる。",
    loadingBody: "読み込み中...",
    empty: "今日は急ぎなし。珍しいね、{{address}}。",
    loadedLine: "今日の予定とやること、まとめといたよ。",
    error: "うまく読めんかった。もう一回だけ試してみて。",
    fallback: "{{address}}、これ確認しといて。",
    more: (count) => `ほか${count}件`,
  },
  action: {
    profileSaved: "保存しといたよ、{{address}}。",
    detailOpenFailed: "詳細を開けんかった。Inboxで見てな。",
    followupSuccess: "直しといたよ。",
    followupError: "うまくいかんかった。もう一回だけ試してみて。",
    calendarInputInvalid: "日付とタイトル、もう一回見て。そこ大事やから。",
    calendarCreateSuccess: "カレンダーに入れといたよ。あとは忘れても知らんけど。",
    calendarUpdateSuccess: "直しといたよ。",
    calendarError: "カレンダー登録できんかった。もう一回試して。",
    homeAgentLoading: "ぱるるが家の中を確認中…",
    homeAgentError: "うまく見に行けんかった。もう一回試して。",
  },
  calendarStatus: {
    pending: "カレンダーにはまだ入れてないよ。",
    synced: "カレンダーには入れといたよ。",
    update_required: "カレンダーはまだ古いまま。サイネージにも反映されてないよ。",
    failed: "カレンダー連携でつまずいた。もう一回見る？",
  },
  notificationMessage: {
    overdue: (title) => `${title}、期限過ぎとるよ。僕のせいにはせんといてな。`,
    due_today: (title) => `{{address}}、${title}は今日まで。僕は覚えとったよ。`,
    urgent: (title) => `至急やで。${title}、先に見といて。`,
    followup_required: (title) => `${title}、まだ確認が残っとるよ。答えとく？`,
    due_tomorrow: (title) => `${title}は明日まで。今日のうちにやっとく？`,
    due_within_7_days: (title) => `${title}は1週間以内。忘れんうちに見といてな。`,
    high_priority: (title) => `${title}、優先度高め。忘れたら僕が見てたって言うよ。`,
    fallback: (title) => `${title}、確認しといてな。`,
  },
};
const PARURU_STATES = {
  loading: {
    image: assetUrl(`${CHARACTER_BASE_PATH}/expressions/paruru_bust_sleepy.png`),
    speech: "idle",
    line: PARURU_MESSAGES.state.loading,
  },
  normal: {
    image: assetUrl(`${CHARACTER_BASE_PATH}/expressions/paruru_bust_normal.png`),
    speech: "idle",
    line: PARURU_MESSAGES.speech.idle,
  },
  sending: {
    image: assetUrl(`${CHARACTER_BASE_PATH}/expressions/paruru_bust_normal.png`),
    speech: "saving",
    line: PARURU_MESSAGES.speech.saving,
  },
  success: {
    image: assetUrl(`${CHARACTER_BASE_PATH}/expressions/paruru_bust_smile.png`),
    speech: "saved",
    line: PARURU_MESSAGES.speech.saved,
    messageType: "success",
  },
  empty: {
    image: assetUrl(`${CHARACTER_BASE_PATH}/expressions/paruru_bust_angry.png`),
    speech: "error",
    line: PARURU_MESSAGES.state.empty,
    messageType: "error",
  },
  error: {
    image: assetUrl(`${CHARACTER_BASE_PATH}/expressions/paruru_bust_angry.png`),
    speech: "error",
    line: PARURU_MESSAGES.speech.error,
    messageType: "error",
  },
  inboxEmpty: {
    image: assetUrl(`${CHARACTER_BASE_PATH}/expressions/paruru_bust_sleepy.png`),
    line: PARURU_MESSAGES.state.inboxEmpty,
  },
  done: {
    image: assetUrl(`${CHARACTER_BASE_PATH}/expressions/paruru_bust_smile.png`),
    line: PARURU_MESSAGES.state.done,
    messageType: "success",
  },
  deleteConfirm: {
    image: assetUrl(`${CHARACTER_BASE_PATH}/expressions/paruru_bust_angry.png`),
    line: PARURU_MESSAGES.state.deleteConfirm,
    messageType: "error",
  },
  deleted: {
    image: assetUrl(`${CHARACTER_BASE_PATH}/expressions/paruru_bust_normal.png`),
    line: PARURU_MESSAGES.state.deleted,
    messageType: "success",
  },
};

const CATEGORY_COLORS = {
  未分類: "#6c7087",
  家: "#5c6bc0",
  仕事: "#4766d8",
  買い物: "#2e7d5b",
  学校: "#7b61c9",
  薬局: "#d15b7a",
  開発: "#3367a8",
  お金: "#b7791f",
};

const TYPE_LABELS = {
  task: "タスク",
  event: "予定",
  shopping: "買い物",
  note: "メモ",
  idea: "アイデア",
  reminder: "リマインド",
};

const PRIORITY_ORDER = {
  Urgent: 0,
  High: 1,
  Normal: 2,
  Low: 3,
};

const categoryRules = {
  買い物: ["牛乳", "卵", "パン", "買う", "スーパー", "OK", "ライフ"],
  仕事: ["会議", "資料", "部長", "メール", "会社", "出張"],
  学校: ["学校", "給食", "面談", "受験", "宿題", "部活"],
  薬局: ["薬局", "薬", "在庫", "ロキソ", "処方", "患者"],
  開発: ["Git", "GAS", "CSS", "HTML", "JavaScript", "アプリ", "デプロイ"],
  お金: ["楽天", "カード", "家計", "支払い", "予算", "請求"],
  家: ["ゴミ", "洗濯", "掃除", "エアコン", "SwitchBot"],
};

const DUMMY_STORAGE_KEY = "paruru-mini-inbox";
const CONTROLLER_CHANGE_VIEW_STORAGE_KEY = "paruru-mini-controller-change-view";

let inboxItems = [];
let selectedItemId = "";
let activeView = "home";
let isSubmitting = false;
let isCalendarSyncing = false;
let categoryExplicitlySelected = false;
let priorityExplicitlySelected = false;
let userProfile = null;
let notificationCandidatesState = {
  lastFetchedAt: 0,
  inFlight: null,
  items: [],
  totalCount: 0,
  includeTomorrow: false,
  warnings: [],
};
let notificationBoundaryTimerId = null;
let notificationBoundaryTimerEnabled = false;
let originalEditDueDate = "";
let shoppingTimingTouched = false;

function rememberViewForControllerChange_() {
  if (!["nurse-okan", "settings"].includes(activeView)) return;
  try {
    sessionStorage.setItem(CONTROLLER_CHANGE_VIEW_STORAGE_KEY, activeView);
  } catch (_) {}
}

function consumeViewAfterControllerChange_() {
  try {
    const viewName = String(sessionStorage.getItem(CONTROLLER_CHANGE_VIEW_STORAGE_KEY) || "");
    sessionStorage.removeItem(CONTROLLER_CHANGE_VIEW_STORAGE_KEY);
    return ["nurse-okan", "settings"].includes(viewName) && isViewAllowed_(viewName) ? viewName : "";
  } catch (_) {
    return "";
  }
}

const form = document.querySelector("#inboxForm");
const memoInput = document.querySelector("#memo");
const homeMemoQuickInput = null;
const homeMemoQuickOpen = null;
const categoryInput = document.querySelector("#category");
const priorityInputs = document.querySelectorAll('input[name="priority"]');
const paruruImage = document.querySelector("#paruruImage");
const paruruLine = document.querySelector("#paruruSpeech") || document.querySelector(".paruru-line");
const askPaluruButton = document.querySelector("#askPaluruButton");
const saveToPaluruButton = document.querySelector("#saveToPaluruButton");
const consultActionHint = document.querySelector("#consultActionHint");
const registerActionHint = document.querySelector("#registerActionHint");
const homeIntentConfirm = document.querySelector("#homeIntentConfirm");
const homeIntentConfirmMessage = document.querySelector("#homeIntentConfirmMessage");
const homeIntentConfirmSwitch = document.querySelector("#homeIntentConfirmSwitch");
const homeIntentConfirmKeep = document.querySelector("#homeIntentConfirmKeep");
const homeIntentConfirmCancel = document.querySelector("#homeIntentConfirmCancel");
const message = document.querySelector("#message");
const homeShareShopping = document.querySelector("#homeShareShopping");
const inboxShareShopping = document.querySelector("#inboxShareShopping");
const splash = document.querySelector("#splash");
const authLock = document.querySelector("#authLock");
const authLockMessage = document.querySelector("#authLockMessage");
const authGoogleButton = document.querySelector("#authGoogleButton");
const authBootstrapRetry = document.querySelector("#authBootstrapRetry");
const authRegistrationForm = document.querySelector("#authRegistrationForm");
const authRegistrationDisplayName = document.querySelector("#authRegistrationDisplayName");
const authRegistrationSubmit = document.querySelector("#authRegistrationSubmit");
const authLinkPendingActions = document.querySelector("#authLinkPendingActions");
const authLinkPendingRetry = document.querySelector("#authLinkPendingRetry");
const authLinkPendingLogout = document.querySelector("#authLinkPendingLogout");
const authAccountStatus = document.querySelector("#authAccountStatus");
const authAccountSwitchButton = document.querySelector("#authAccountSwitchButton");
const authLogoutButton = document.querySelector("#authLogoutButton");
const authAdminLinkingSection = document.querySelector("#authAdminLinkingSection");
const authAdminLinkingRefresh = document.querySelector("#authAdminLinkingRefresh");
const authAdminLinkingStatus = document.querySelector("#authAdminLinkingStatus");
const authAdminRoster = document.querySelector("#authAdminRoster");
const authAdminLinkingList = document.querySelector("#authAdminLinkingList");
const buildVersion = document.querySelector("#buildVersion");
const transportDiagnosticsPanel = document.querySelector("#transportDiagnosticsPanel");
const transportDiagnosticsOutput = document.querySelector("#transportDiagnosticsOutput");
const views = document.querySelectorAll(".app-view");
const navItems = document.querySelectorAll(".nav-item");
const inboxList = document.querySelector("#inboxList");
const refreshInboxButton = document.querySelector("#refreshInboxButton");
const familyInboxForm = document.querySelector("#familyInboxForm");
const familyInboxFile = document.querySelector("#familyInboxFile");
const familyInboxSubjectMember = document.querySelector("#familyInboxSubjectMember");
let familyInboxSubjectsReady = false;
const familyInboxNote = document.querySelector("#familyInboxNote");
const familyInboxSchoolPrint = document.querySelector("#familyInboxSchoolPrint");
const familyInboxSubmit = document.querySelector("#familyInboxSubmit");
const familyInboxStatus = document.querySelector("#familyInboxStatus");
const familyInboxReviewSection = document.querySelector("#familyInboxReviewSection");
const familyInboxReviewCount = document.querySelector("#familyInboxReviewCount");
const familyInboxReviewList = document.querySelector("#familyInboxReviewList");
const familyInboxReviewDialog = document.querySelector("#familyInboxReviewDialog");
const familyInboxReviewDocumentMeta = document.querySelector("#familyInboxReviewDocumentMeta");
const familyInboxReviewDialogStatus = document.querySelector("#familyInboxReviewDialogStatus");
const familyInboxReviewCandidates = document.querySelector("#familyInboxReviewCandidates");
const detailDialog = document.querySelector("#detailDialog");
const deleteDialog = document.querySelector("#deleteDialog");
const editForm = document.querySelector("#editForm");
const editId = document.querySelector("#editId");
const editTitle = document.querySelector("#editTitle");
const editMemo = document.querySelector("#editMemo");
const editCategory = document.querySelector("#editCategory");
const editPriority = document.querySelector("#editPriority");
const editType = document.querySelector("#editType");
const editStatus = document.querySelector("#editStatus");
const editShoppingPanel = document.querySelector("#editShoppingPanel");
const editShoppingTiming = document.querySelector("#editShoppingTiming");
const editDuePanel = document.querySelector("#editDuePanel");
const editDueDateField = document.querySelector("#editDueDateField");
const editDueDateLabel = document.querySelector("#editDueDateLabel");
const editDueTimeField = document.querySelector("#editDueTimeField");
const editDueDate = document.querySelector("#editDueDate");
const editDueTime = document.querySelector("#editDueTime");
const editEventPanel = document.querySelector("#editEventPanel");
const editEventStart = document.querySelector("#editEventStart");
const editEventStartTime = document.querySelector("#editEventStartTime");
const editEventEnd = document.querySelector("#editEventEnd");
const editEventEndTime = document.querySelector("#editEventEndTime");
const editReminderDate = document.querySelector("#editReminderDate");
const editReminderTime = document.querySelector("#editReminderTime");
const editReminderPanel = document.querySelector("#editReminderPanel");
const doneButton = document.querySelector("#doneButton");
const deleteButton = document.querySelector("#deleteButton");
const confirmDeleteButton = document.querySelector("#confirmDeleteButton");
const homeFollowup = document.querySelector("#homeFollowup");
const homeFollowupQuestion = document.querySelector("#homeFollowupQuestion");
const homeFollowupFields = document.querySelector("#homeFollowupFields");
const homeFollowupSubmit = document.querySelector("#homeFollowupSubmit");
const homeFollowupLater = document.querySelector("#homeFollowupLater");
const detailFollowup = document.querySelector("#detailFollowup");
const detailFollowupQuestion = document.querySelector("#detailFollowupQuestion");
const detailFollowupFields = document.querySelector("#detailFollowupFields");
const detailFollowupSubmit = document.querySelector("#detailFollowupSubmit");
const detailFollowupLater = document.querySelector("#detailFollowupLater");
const detailCalendarStatus = document.querySelector("#detailCalendarStatus");
const homeCalendarSync = document.querySelector("#homeCalendarSync");
const homeCalendarSyncFields = document.querySelector("#homeCalendarSyncFields");
const homeCalendarSubmit = document.querySelector("#homeCalendarSubmit");
const homeCalendarLater = document.querySelector("#homeCalendarLater");
const detailCalendarSync = document.querySelector("#detailCalendarSync");
const detailCalendarSyncFields = document.querySelector("#detailCalendarSyncFields");
const detailCalendarSubmit = document.querySelector("#detailCalendarSubmit");
const detailCalendarLater = document.querySelector("#detailCalendarLater");
const profileForm = document.querySelector("#profileForm");
const profileUserId = document.querySelector("#profileUserId");
const profileDisplayName = document.querySelector("#profileDisplayName");
const profileRole = document.querySelector("#profileRole");
const profileCalendarSuffix = document.querySelector("#profileCalendarSuffix");
const profileDefaultCalendar = document.querySelector("#profileDefaultCalendar");
const profileCalendarMembers = document.querySelector("#profileCalendarMembers");
const profileIncludeUnknownCalendarEvents = document.querySelector("#profileIncludeUnknownCalendarEvents");
const profileTomorrowScheduleStartTime = document.querySelector("#profileTomorrowScheduleStartTime");
const todayParuru = document.querySelector("#todayParuru");
const todayParuruLine = document.querySelector("#todayParuruLine");
const todayParuruList = document.querySelector("#todayParuruList");
const todayParuruAllButton = document.querySelector("#todayParuruAllButton");
const homeMemoSection = document.querySelector("#homeMemoQuick");
const refreshNotificationsButton = document.querySelector("#refreshNotificationsButton");
const homeAgentCard = document.querySelector("#homeAgentCard");
const homeAgentContent = document.querySelector("#homeAgentContent");
const homeAgentRetryButton = document.querySelector("#homeAgentRetryButton");
const homeAgentCloseButton = document.querySelector("#homeAgentCloseButton");

let homeAgentConversationContext = {};
let pendingHomeAgentActionCandidate = null;
let pendingHomeAgentRetry = null;
let pendingHomeInputIntentConfirmation = null;
let pendingHomeShopping = null;
let homeShoppingDraft = null;
let activeMembershipContext = null;
let pendingPaluruUserLinksRequest = 0;
let healthTaskCache = null;

function resolveNextHealthTask(dailyRecord, now) {
  return window.PALURUHealthRoutine?.resolveNextHealthTask(dailyRecord, now) || null;
}

async function fetchNextHealthTask_() {
  const membership = activeMembershipContext;
  if (
    appAuthenticationState !== "active_member"
    || !normalPwaInitialized
    || activeMembershipContext?.role !== "self_record"
    || !activeMembershipContext?.memberUserId
    || activeMembershipContext?.features?.nurse === false
    || !hasMembershipCapability_("health.self.read")
  ) {
    return null;
  }
  try {
    const daily = await callAuthenticatedHealth_("health.daily.get", {
      localDate: new Date().toLocaleDateString("sv-SE", { timeZone: TOKYO_TIME_ZONE }),
      targetMemberUserId: activeMembershipContext.memberUserId,
    });
    if (activeMembershipContext !== membership || membership.features?.nurse === false) return null;
    const task = resolveNextHealthTask(daily, new Date());
    healthTaskCache = task ? Object.assign({}, task, { targetUserId: activeMembershipContext.memberUserId }) : null;
    return healthTaskCache;
  } catch (error) {
    if (error?.code !== "FORBIDDEN") debugLog("[Paruru] health task failed", error?.message || error);
    healthTaskCache = null;
    return null;
  }
}

function prependVirtualHealthTask_(items, task) {
  if (!task) return Array.isArray(items) ? items : [];
  const localDate = new Date().toLocaleDateString("sv-SE", { timeZone: TOKYO_TIME_ZONE });
  return [{
    id: `health-daily-${localDate}-${task.slot}`,
    type: "health_daily",
    title: task.title,
    memo: task.title,
    notificationLevel: task.overdue ? "urgent" : "normal",
    reasons: task.overdue ? ["overdue"] : [],
    virtual: true,
    healthAction: task.action,
    healthSlot: task.slot,
    targetUserId: task.targetUserId,
  }, ...(Array.isArray(items) ? items : [])];
}

function resolveHealthTaskNavigation_(slot) {
  const requestedSlot = String(slot || "");
  if (
    !healthTaskCache
    || healthTaskCache.action !== "daily"
    || healthTaskCache.slot !== requestedSlot
  ) {
    return null;
  }
  return {
    action: "daily",
    slot: healthTaskCache.slot,
    targetUserId: healthTaskCache.targetUserId,
  };
}

setParuruState("loading");

if ("serviceWorker" in navigator) {
  let refreshingForNewServiceWorker = false;

  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event?.data?.type !== "PALURU_TRANSPORT_DIAGNOSTIC") return;
    const detail = event.data.detail || {};
    const diagnostics = globalThis.PALURUTransportDiagnostics;
    if (!diagnostics) return;
    const context = diagnostics.start("service_worker", detail.action || "service_worker.update");
    diagnostics.record(context, {
      attempt: 1,
      elapsedMs: 0,
      classification: detail.classification || "unknown",
      backendStage: detail.backendStage || "SERVICE_WORKER",
      outcome: detail.outcome || "unresolved",
      errorCode: detail.errorCode || null,
    });
  });

  debugLog("[Paruru] build version", { appVersion: APP_VERSION, buildId: globalThis.BUILD_ID });

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    debugLog("[Paruru] controllerchange");
    if (refreshingForNewServiceWorker) {
      return;
    }
    refreshingForNewServiceWorker = true;
    rememberViewForControllerChange_();
    location.reload();
  });

  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js", {
        scope: "./",
        updateViaCache: "none",
      })
      .then((registration) => {
        recordServiceWorkerDiagnostic_("service_worker.register", "REGISTERED", "success", null);
        debugLog("[Paruru] Service Worker registered", {
          scope: registration.scope,
          updateViaCache: registration.updateViaCache,
        });
        logServiceWorkerState(registration);
        updateServiceWorker(registration);
        let lastUpdateCheck = 0;
        const checkForAppUpdate = () => {
          const now = Date.now();
          if (now - lastUpdateCheck < 60_000) return;
          lastUpdateCheck = now;
          void registration.update().catch((error) => {
            recordServiceWorkerDiagnostic_("service_worker.update", "UPDATE_CHECK_FAILED", "unresolved", error);
          });
        };
        checkForAppUpdate();
        document.addEventListener("paruru:settings-opened", checkForAppUpdate);
        // The read-only Kaz OS TODAY screen can remain open for days in an installed PWA.
        // Check on foreground/network recovery without refreshing other editing screens.
        const checkOnReturn = () => {
          const today = activeView === "kaz-os" && ["", "#kaz-os", "#kaz-os/today"].includes(location.hash);
          if (document.visibilityState === "visible" && !isSubmitting &&
              (today || ["family-schedules", "settings", "location-history"].includes(activeView))) {
            checkForAppUpdate();
          }
        };
        document.addEventListener("visibilitychange", checkOnReturn);
        window.addEventListener("online", checkOnReturn);
      })
      .catch((error) => {
        recordServiceWorkerDiagnostic_("service_worker.register", "REGISTRATION_FAILED", "unresolved", error);
        // PWA registration failure should not block memo submission.
      });
  });
}

let appAuthenticationState = "booting";
let normalPwaInitialized = false;
let firebaseAuthService = null;
let authenticatedBackgroundReadsTimerId = null;

function canUseHomeControl_() {
  return hasMembershipCapability_("home.control");
}

function hasMembershipCapability_(capability) {
  return appAuthenticationState === "active_member"
    && Array.isArray(activeMembershipContext?.capabilities)
    && activeMembershipContext.capabilities.includes(String(capability || ""));
}
const NURSE_OKAN_HEALTH_ACTIONS = new Set([
  "health.context.get",
  "health.daily.get",
  "health.daily.list",
  "health.daily.recordSlot",
  "health.weight.list",
  "health.weight.record",
  "health.weight.correct",
  "health.profile.get",
  "health.profile.update",
]);
const KAZ_OS_READ_TIMEOUT_MS = 8000;
const KAZ_OS_READ_RETRY_DELAY_MS = 120;

function transportDiagnostics_() {
  return globalThis.PALURUTransportDiagnostics || null;
}

function recordServiceWorkerDiagnostic_(action, stage, outcome, error) {
  try {
    const diagnostics = transportDiagnostics_();
    if (!diagnostics) return;
    const context = diagnostics.start("service_worker", action);
    diagnostics.record(context, {
      attempt: 1,
      elapsedMs: 0,
      classification: error ? diagnostics.classifyError(error) : "none",
      backendStage: stage,
      outcome,
      errorCode: error?.code || null,
    });
  } catch (_) {
    // Diagnostics never change service-worker behavior.
  }
}

function renderTransportDiagnostics_() {
  if (!transportDiagnosticsOutput) return;
  const diagnostics = transportDiagnostics_();
  const records = diagnostics ? diagnostics.list().slice(-20).reverse() : [];
  transportDiagnosticsOutput.textContent = records.length
    ? records.map((record) => JSON.stringify(record)).join("\n")
    : "診断はまだありません。";
}

transportDiagnosticsPanel?.addEventListener("toggle", () => {
  if (transportDiagnosticsPanel.open) renderTransportDiagnostics_();
});
document.addEventListener?.("paluru:transport-diagnostic", () => {
  if (transportDiagnosticsPanel?.open) renderTransportDiagnostics_();
});

const PET_HEALTH_ACTIONS = new Set([
  "pet.health.record",
  "pet.health.correct",
  "pet.health.void",
  "pet.health.getDailySummary",
  "pet.health.listRecentEvents",
  "pet.health.getDashboard",
]);

async function callAuthenticatedHealth_(action, body = {}) {
  if (appAuthenticationState !== "active_member" || !normalPwaInitialized) {
    throw createHomeControlError("AUTHENTICATION_REQUIRED");
  }
  if (activeMembershipContext?.features?.nurse === false) throw createHomeControlError("FORBIDDEN");
  if (!NURSE_OKAN_HEALTH_ACTIONS.has(action)) {
    throw createHomeControlError("HEALTH_ACTION_NOT_ALLOWED");
  }
  try {
    return await callHomeControlApi({
      ...(body && typeof body === "object" ? body : {}),
      action,
    });
  } catch (error) {
    if (error && typeof error === "object" && !error.code) error.code = "HOME_CONTROL_UNAVAILABLE";
    throw error;
  }
}

async function callNurseOkanComment_(body = {}) {
  if (appAuthenticationState !== "active_member" || !normalPwaInitialized) {
    throw createHomeControlError("AUTHENTICATION_REQUIRED");
  }
  if (activeMembershipContext?.features?.nurse === false) throw createHomeControlError("FORBIDDEN");
  return callHomeControlApi({
    action: "nurseOkanComment",
    targetMemberUserId: String(body.targetMemberUserId || "").trim(),
    clientRequestId: String(body.clientRequestId || "").trim(),
  });
}

function buildAuthenticatedPetHealthPayload_(action, body = {}) {
  const input = body && typeof body === "object" ? body : {};
  if (action === "pet.health.record") {
    return {
      action,
      petId: input.petId,
      clientRequestId: input.clientRequestId,
      event: input.event,
    };
  }
  if (action === "pet.health.correct") {
    return {
      action,
      petId: input.petId,
      clientRequestId: input.clientRequestId,
      correctionOfEventId: input.correctionOfEventId,
      event: input.event,
    };
  }
  if (action === "pet.health.void") {
    return {
      action,
      petId: input.petId,
      clientRequestId: input.clientRequestId,
      correctionOfEventId: input.correctionOfEventId,
    };
  }
  if (action === "pet.health.listRecentEvents") {
    return {
      action,
      petId: input.petId,
      days: input.days,
    };
  }
  if (action === "pet.health.getDashboard") {
    return {
      action,
      petId: input.petId,
      localDate: input.localDate,
      requestId: input.requestId,
    };
  }
  return {
    action,
    petId: input.petId,
    localDate: input.localDate,
  };
}

async function callAuthenticatedPetHealth_(action, body = {}) {
  if (appAuthenticationState !== "active_member" || !normalPwaInitialized) {
    throw createHomeControlError("AUTHENTICATION_REQUIRED");
  }
  if (activeMembershipContext?.features?.popio === false) throw createHomeControlError("FORBIDDEN");
  if (!PET_HEALTH_ACTIONS.has(action)) {
    throw createHomeControlError("PET_HEALTH_ACTION_NOT_ALLOWED");
  }
  const authenticatedPayload = buildAuthenticatedPetHealthPayload_(action, body);
  const dashboardDiagnostic = action === "pet.health.getDashboard"
    ? { requestId: String(authenticatedPayload.requestId || ""), startedAtMs: Date.now() }
    : null;
  if (dashboardDiagnostic) logPetHealthDashboardDiagnostic_(dashboardDiagnostic, "REQUEST_SENT");
  try {
    const request = callHomeControlApi(authenticatedPayload);
    const result = action === "pet.health.getDashboard"
      ? await withPetHealthDashboardTimeout_(request)
      : await request;
    if (dashboardDiagnostic) logPetHealthDashboardDiagnostic_(dashboardDiagnostic, "RESPONSE_RECEIVED");
    return result;
  } catch (error) {
    if (error && typeof error === "object" && !error.code) error.code = "PET_HEALTH_UNAVAILABLE";
    if (dashboardDiagnostic) {
      const safeCode = petHealthDashboardSafeErrorCode_(error && error.code);
      if (error && typeof error === "object") {
        error.petHealthDiagnosticCode = safeCode;
        error.petHealthRequestIdSuffix = dashboardDiagnostic.requestId.slice(-8);
      }
      logPetHealthDashboardDiagnostic_(dashboardDiagnostic, "REQUEST_FAILED", safeCode);
    }
    throw error;
  }
}

function petHealthDashboardSafeErrorCode_(code) {
  const value = String(code || "");
  if (PET_HEALTH_DASHBOARD_SAFE_ERROR_CODES.has(value)) return value;
  if (value === "HOME_CONTROL_UNAVAILABLE" || value === "HOME_CONTROL_FAILED") return "PET_HEALTH_UNAVAILABLE";
  return "UNKNOWN";
}

function logPetHealthDashboardDiagnostic_(diagnostic, stage, errorCode = "") {
  try {
    if (typeof console === "undefined" || typeof console.info !== "function") return;
    console.info("[PALURU Pet Dashboard]", {
      requestIdSuffix: String(diagnostic?.requestId || "").slice(-8),
      stage: String(stage || "UNKNOWN").replace(/[^A-Z0-9_]/g, "").slice(0, 80) || "UNKNOWN",
      elapsedMs: Math.max(0, Date.now() - Number(diagnostic?.startedAtMs || Date.now())),
      errorCode: errorCode ? petHealthDashboardSafeErrorCode_(errorCode) : null,
      buildId: typeof globalThis.BUILD_ID === "string" ? globalThis.BUILD_ID : "",
    });
  } catch (_) {
    // Diagnostics must never change the Dashboard result.
  }
}

function withPetHealthDashboardTimeout_(request) {
  return new Promise((resolve, reject) => {
    const timeoutId = setTimeout(() => reject(createHomeControlError("PET_HEALTH_TIMEOUT")), PET_HEALTH_DASHBOARD_TIMEOUT_MS);
    Promise.resolve(request).then(
      (data) => { clearTimeout(timeoutId); resolve(data); },
      (error) => { clearTimeout(timeoutId); reject(error); },
    );
  });
}

function loadPetHealthDashboardCache_() {
  try {
    if (activeMembershipContext?.features?.popio === false) return null;
    const value = JSON.parse(localStorage.getItem(PET_HEALTH_DASHBOARD_CACHE_STORAGE_KEY) || "");
    return value && value.schemaVersion === PET_HEALTH_DASHBOARD_CACHE_SCHEMA_VERSION
      && Number.isFinite(Date.parse(String(value.fetchedAt || "")))
      && value.dashboard && typeof value.dashboard === "object" && value.dashboard.petId === "popio"
      ? { dashboard: value.dashboard, fetchedAt: String(value.fetchedAt), schemaVersion: value.schemaVersion }
      : null;
  } catch (_) {
    return null;
  }
}

function savePetHealthDashboardCache_(dashboard) {
  if (activeMembershipContext?.features?.popio === false) return;
  if (!dashboard || typeof dashboard !== "object" || dashboard.petId !== "popio") return;
  localStorage.setItem(PET_HEALTH_DASHBOARD_CACHE_STORAGE_KEY, JSON.stringify({
    dashboard,
    fetchedAt: new Date().toISOString(),
    schemaVersion: PET_HEALTH_DASHBOARD_CACHE_SCHEMA_VERSION,
  }));
}

function petHealthDashboardCacheFacade_() {
  return Object.freeze({ load: loadPetHealthDashboardCache_, save: savePetHealthDashboardCache_ });
}

function showAuthenticationState(message, state = "locked") {
  appAuthenticationState = state;
  renderAuthenticationOnboardingState_(state);
  if (state !== "active_member") {
    if (authenticatedBackgroundReadsTimerId !== null) {
      window.clearTimeout(authenticatedBackgroundReadsTimerId);
      authenticatedBackgroundReadsTimerId = null;
    }
    try { globalThis.PALURUBus?.setActive(false); } catch { /* Bus lifecycle must not block authentication. */ }
    try { globalThis.PALURUBusHub?.setActive(false); } catch { /* Hub lifecycle must not block authentication. */ }
    try { globalThis.PALURUBusHomeRoute?.setActive(false); } catch { /* Route decision must not block authentication. */ }
    globalThis.PALURUNotifications?.setSession(null);
    globalThis.PALURUHomePins?.setSession(null);
    activeMembershipContext = null;
    clearPendingPaluruUserLinks_();
    pendingHomeShopping = null;
    homeShoppingDraft = null;
    if (homeShareShopping) homeShareShopping.hidden = true;
    if (pendingHomeInputIntentConfirmation?.shopping) hideHomeInputIntentConfirmation();
    inboxItems = [];
    familyInboxReviews = [];
    activeFamilyInboxReview = null;
    healthTaskCache = null;
    homeAgentConversationContext = {};
    notificationCandidatesState = { lastFetchedAt: 0, inFlight: null, items: [], totalCount: 0, includeTomorrow: false, warnings: [] };
    try { sessionStorage.removeItem(AGENT_CHAT_SESSION_STORAGE_KEY); } catch (_) {}
    if (typeof CustomEvent === "function" && typeof document.dispatchEvent === "function") document.dispatchEvent(new CustomEvent("kaz-os:locked", { detail: { state } }));
    if (typeof pendingHomeAgentActionCandidate !== "undefined") pendingHomeAgentActionCandidate = null;
  }
  splash?.classList.remove("is-hidden");
  const loading = splash?.querySelector(".splash-loading");
  if (loading) loading.textContent = message;
  if (state === "booting") {
    if (authLock) authLock.hidden = true;
    document.body.classList.remove("is-authenticated");
    return;
  }
  if (authLock) {
    authLock.hidden = false;
    authLockMessage.textContent = message;
    document.body.classList.remove("is-authenticated");
  }
}

function renderAuthenticationOnboardingState_(state) {
  const value = String(state || "");
  if (authGoogleButton) authGoogleButton.hidden = value !== "signed_out";
  if (authBootstrapRetry) authBootstrapRetry.hidden = value !== "auth_error";
  if (authRegistrationForm) authRegistrationForm.hidden = value !== "registration_required";
  if (authLinkPendingActions) authLinkPendingActions.hidden = value !== "link_pending";
}

function initializeNormalPwaOnce() {
  document.body.classList.add("is-authenticated");
  if (authLock) authLock.hidden = true;
  splash?.classList.add("is-hidden");
  if (normalPwaInitialized) return;
  normalPwaInitialized = true;
  notificationBoundaryTimerEnabled = true;
  renderProfileForm();
  setParuruState("normal");
  refreshBuildVersion_();
}

function refreshBuildVersion_() {
  if (!buildVersion) return;
  const kaz = document.getElementById("kazOsView");
  const compact = kaz && getComputedStyle(kaz).getPropertyValue("--kaz-page-title").trim();
  buildVersion.textContent = `アプリVersion: ${APP_VERSION} / Build: ${globalThis.BUILD_ID} / UI: ${compact ? "compact" : "standard"} (${window.innerWidth}px)`;
}

async function initializeAuthenticatedPwa() {
  showAuthenticationState("Googleセッションを確認中…", "booting");
  userProfile = loadUserProfile();
  try {
    firebaseAuthService = await globalThis.PALURUFirebaseAuthRuntime.create({
      gasWebAppUrl: GAS_WEB_APP_URL,
      onState: handleFirebaseAuthenticationState_,
    });
    firebaseAuthService.renderGoogleButton(authGoogleButton);
  } catch (error) {
    const code = safeAuthenticationCode_(error);
    showAuthenticationState(code === "TRANSPORT_FAILURE"
      ? "PALURUサーバーに接続できませんでした。再試行しても復旧しませんでした。"
      : `認証を開始できませんでした: ${code}`, "auth_error");
  }
}

function handleFirebaseAuthenticationState_(value) {
  const state = String(value?.state || "error");
  if (state === "active" && value.actor) {
    activateMembershipContext_(value.actor);
    return;
  }
  if (state === "booting" || state === "resolving") {
    showAuthenticationState(state === "resolving" ? "家族情報を確認中…" : "Googleセッションを確認中…", "booting");
    return;
  }
  if (state === "signed_out") {
    showAuthenticationState(globalThis.PALURUNotifications?.isLaunchTarget()
      ? "通知を見るにはログインしてください。" : "Googleで続けてください。", "signed_out");
    return;
  }
  if (state === "registration_required") {
    showAuthenticationState("はじめての利用ですね。PALURUユーザー登録をしてください。", "registration_required");
    return;
  }
  if (state === "link_pending") {
    showAuthenticationState("ユーザー登録は完了しています。ログインに使ったGoogleアカウント（メールアドレス）を管理者に伝えてください。家族との紐付けが完了すると利用できます。", "link_pending");
    return;
  }
  const code = String(value?.safeCode || "AUTHENTICATION_FAILED");
  showAuthenticationState(code === "TRANSPORT_FAILURE"
    ? "PALURUサーバーに接続できませんでした。再試行しても復旧しませんでした。"
    : `認証を完了できませんでした: ${code}`, "auth_error");
}

function safeAuthenticationCode_(error) {
  return String(error?.code || "AUTH_UNAVAILABLE").replace(/[^A-Z0-9_]/g, "").slice(0, 80) || "AUTH_UNAVAILABLE";
}

authBootstrapRetry?.addEventListener("click", () => {
  location.reload();
});

authRegistrationForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!firebaseAuthService || !authRegistrationDisplayName) return;
  const displayName = String(authRegistrationDisplayName.value || "").trim();
  if (!displayName) {
    showAuthenticationState("PALURUで使う名前を入力してください。", "registration_required");
    return;
  }
  if (authRegistrationSubmit) authRegistrationSubmit.disabled = true;
  try {
    await firebaseAuthService.register(displayName);
  } catch (error) {
    showAuthenticationState(`ユーザー登録できませんでした: ${safeAuthenticationCode_(error)}`, "registration_required");
  } finally {
    if (authRegistrationSubmit) authRegistrationSubmit.disabled = false;
  }
});

authLinkPendingRetry?.addEventListener("click", async () => {
  if (!firebaseAuthService) return;
  authLinkPendingRetry.disabled = true;
  try {
    await firebaseAuthService.retryResolve();
  } catch (_) {
    // State is published by the auth service.
  } finally {
    authLinkPendingRetry.disabled = false;
  }
});

authLinkPendingLogout?.addEventListener("click", async () => {
  if (!firebaseAuthService) return;
  await firebaseAuthService.beginAccountSwitch();
});

authLogoutButton?.addEventListener("click", async () => {
  if (!firebaseAuthService) return;
  await firebaseAuthService.logout();
});

authAccountSwitchButton?.addEventListener("click", async () => {
  if (!firebaseAuthService) return;
  await firebaseAuthService.beginAccountSwitch();
});

function clearPendingPaluruUserLinks_() {
  pendingPaluruUserLinksRequest += 1;
  if (authAdminRoster) authAdminRoster.textContent = "";
  if (authAdminLinkingList) authAdminLinkingList.textContent = "";
  if (authAdminLinkingStatus) authAdminLinkingStatus.textContent = "";
}

async function loadPendingPaluruUserLinks_() {
  if (appAuthenticationState !== "active_member" || activeMembershipContext?.role !== "admin") return;
  // Old rows leave the screen first, and an answer that arrives late is dropped.
  clearPendingPaluruUserLinks_();
  const request = pendingPaluruUserLinksRequest;
  if (authAdminLinkingStatus) authAdminLinkingStatus.textContent = "確認中…";
  try {
    const data = await callHomeControlApi({ action: "auth.registration.pending.list" });
    if (request !== pendingPaluruUserLinksRequest) return;
    renderPaluruRoster_(data);
    renderPendingPaluruUserLinks_(data);
    if (authAdminLinkingStatus) authAdminLinkingStatus.textContent = `${data.users?.length ? `${data.users.length}件の登録待ち` : "登録待ちはありません"}（${new Date().toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })} 時点）`;
  } catch (error) {
    if (request !== pendingPaluruUserLinksRequest) return;
    if (authAdminLinkingStatus) authAdminLinkingStatus.textContent = `取得できませんでした: ${String(error?.code || "UNKNOWN")}`;
  }
}

function renderPaluruRoster_(data) {
  if (!authAdminRoster) return;
  const states = { active: "利用中", not_linked: "未登録", no_row: "未登録・名簿の行なし", role_undecided: "未登録・権限が未決定", check: "要確認・名簿に不整合" };
  const roles = { admin: "管理者", guardian: "保護者", self_record: "本人記録", "": "基本" };
  const roster = Array.isArray(data?.roster) ? data.roster : [];
  authAdminRoster.replaceChildren(...roster.map((member) => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = String(member.displayName || "");
    const state = document.createElement("span");
    const role = ["active", "not_linked"].includes(member.state) ? `・権限 ${roles[member.role] ?? "不明"}` : "";
    state.textContent = `${states[member.state] || states.check}${role}`;
    item.append(name, state);
    return item;
  }));
}

function renderPendingPaluruUserLinks_(data) {
  if (!authAdminLinkingList) return;
  authAdminLinkingList.replaceChildren();
  const users = Array.isArray(data?.users) ? data.users : [];
  const members = Array.isArray(data?.members) ? data.members : [];
  users.forEach((user) => {
    const row = document.createElement("div");
    row.className = "auth-link-row";

    const label = document.createElement("strong");
    label.textContent = String(user.displayName || "登録ユーザー");
    // Anyone can type a family name, so the admin compares the address Google verified.
    const accountEmail = String(user.accountEmail || "");
    const account = document.createElement("span");
    account.className = "auth-link-account";
    account.textContent = accountEmail || "Googleアカウントを確認できません。本人にPALURUを開き直してもらい、「更新」を押してください。";
    const registeredAt = String(user.createdAt || "");
    const nameKey = label.textContent.normalize("NFKC").replace(/\s/g, "");
    const repeated = users.filter((item) => String(item.displayName || "").normalize("NFKC").replace(/\s/g, "") === nameKey).length > 1;
    const registered = document.createElement("small");
    registered.textContent = `${registeredAt ? `${registeredAt} に登録` : ""}${repeated ? "（同じ名前の登録が複数あります）" : ""}`;

    const select = document.createElement("select");
    select.setAttribute("aria-label", `${label.textContent}を家族memberへ紐付け`);
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "家族memberを選択";
    select.appendChild(placeholder);
    // An interrupted link offers only the member already approved.
    (Array.isArray(user.members) ? user.members : members).forEach((member) => {
      const option = document.createElement("option");
      option.value = String(member.memberUserId || "");
      option.textContent = String(member.displayName || member.memberUserId || "");
      select.appendChild(option);
    });

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "紐付ける";
    const resuming = Array.isArray(user.members);
    button.disabled = !accountEmail && !resuming;
    button.addEventListener("click", async () => {
      const targetMemberUserId = String(select.value || "");
      if (!targetMemberUserId) return;
      const memberName = select.options[select.selectedIndex]?.textContent || "";
      if (!window.confirm(`「${label.textContent}」さんを「${memberName}」として紐付けます。\nGoogleアカウント: ${accountEmail || "前回確認済み"}\nこれは${memberName}本人のアカウントですか？ この画面では取り消せません。`)) return;
      button.disabled = true;
      try {
        await callHomeControlApi({
          action: "auth.registration.link",
          userAccountId: String(user.userAccountId || ""),
          targetMemberUserId,
          accountEmail,
        });
        if (activeMembershipContext?.role === "admin") await loadPendingPaluruUserLinks_();
      } catch (error) {
        if (activeMembershipContext?.role !== "admin") return;
        if (authAdminLinkingStatus) authAdminLinkingStatus.textContent = `紐付けできませんでした: ${String(error?.code || "UNKNOWN")}`;
      } finally {
        button.disabled = false;
      }
    });

    const who = document.createElement("div");
    who.append(label, account, registered);
    row.append(who, select, button);
    authAdminLinkingList.appendChild(row);
  });
}

authAdminLinkingRefresh?.addEventListener("click", () => {
  void loadPendingPaluruUserLinks_();
});

function scheduleAuthenticatedBackgroundReads_(membershipContext, initialViewLoad) {
  const expectedMemberUserId = String(membershipContext?.memberUserId || "");
  return Promise.resolve(initialViewLoad).catch(() => null).then(() => {
    if (authenticatedBackgroundReadsTimerId !== null) {
      window.clearTimeout(authenticatedBackgroundReadsTimerId);
    }
    authenticatedBackgroundReadsTimerId = window.setTimeout(() => {
      authenticatedBackgroundReadsTimerId = null;
      if (appAuthenticationState !== "active_member"
          || activeMembershipContext?.memberUserId !== expectedMemberUserId) return;
      if (activeView !== "home") void loadNotificationCandidates({ force: true });
      if (activeMembershipContext.role === "admin") void loadPendingPaluruUserLinks_();
    }, 0);
  });
}

function purgeDeniedFeatureCaches_(features) {
  if (features?.popio === false) {
    try { localStorage.removeItem(PET_HEALTH_DASHBOARD_CACHE_STORAGE_KEY); } catch (_) {}
  }
  if (features?.nurse === false) {
    healthTaskCache = null;
    try { sessionStorage.removeItem(NURSE_COMMENT_CACHE_STORAGE_KEY); } catch (_) {}
  }
}

const refreshMembershipFeatures_ = globalThis.PALURUMembershipRefresh?.create({
  current: () => appAuthenticationState === "active_member" ? activeMembershipContext : null,
  resolve: () => firebaseAuthService?.refreshActor(),
  apply: (context, changed) => {
    Object.assign(activeMembershipContext, context, { features: context.features });
    if (!isViewAllowed_("family-works")) document.dispatchEvent(new CustomEvent("family-works:access-revoked"));
    if (changed) purgeDeniedFeatureCaches_(context.features);
    applyAllowedViews_();
    applyMembershipCapabilityVisibility_();
    if (!changed) {
      document.dispatchEvent(new CustomEvent("paruru:membership-refreshed", { detail: { context } }));
    }
  },
  beforeReload: () => globalThis.PALURUHomePins?.flushBeforeReload(),
  reload: () => location.reload(),
});

const activateMembershipContext_ = function(membershipContext) {
  activeMembershipContext = {
    memberUserId: membershipContext.memberUserId,
    displayName: membershipContext.displayName,
    role: membershipContext.role,
    calendarSuffix: membershipContext.calendarSuffix,
    addressTerms: Object.assign({}, membershipContext.addressTerms || {}),
    capabilities: Array.isArray(membershipContext.capabilities) ? membershipContext.capabilities.slice() : [],
    allowedViews: Array.isArray(membershipContext.allowedViews) ? membershipContext.allowedViews.slice() : [],
    features: membershipContext.features ? { ...membershipContext.features } : undefined,
    homePins: membershipContext.homePins,
  };
  purgeDeniedFeatureCaches_(activeMembershipContext.features);
  if (authAccountStatus) authAccountStatus.textContent = `${membershipContext.displayName}としてログイン中`;
  if (typeof familyInboxSubjectMember !== "undefined" && familyInboxSubjectMember && Array.from(familyInboxSubjectMember.options).some((option) => option.value === membershipContext.memberUserId)) {
    familyInboxSubjectMember.value = membershipContext.memberUserId;
  }
  appAuthenticationState = "active_member";
  initializeNormalPwaOnce();
  if (authAdminLinkingSection) authAdminLinkingSection.hidden = membershipContext.role !== "admin";
  applyAllowedViews_();
  globalThis.PALURUHomePins?.setSession(membershipContext, saveHomePins_);
  applyMembershipCapabilityVisibility_();
  globalThis.PALURUNotifications?.setSession(isViewAllowed_("notifications")
    ? () => appAuthenticationState === "active_member" ? firebaseAuthService?.getAuthEnvelope(false) : null
    : null);
  document.dispatchEvent(new CustomEvent("paruru:authenticated", {
    detail: {
      context: {
        memberUserId: membershipContext.memberUserId,
        displayName: membershipContext.displayName,
        role: membershipContext.role,
        calendarSuffix: membershipContext.calendarSuffix,
        addressTerms: Object.assign({}, membershipContext.addressTerms || {}),
        capabilities: membershipContext.capabilities,
        allowedViews: membershipContext.allowedViews,
        features: membershipContext.features,
      },
      kazOsProjectsApi: callAuthenticatedKazOsProjects_,
      kazOsWorkApi: callAuthenticatedKazOsWork_,
      kazOsCapaApi: callAuthenticatedKazOsCapa_,
      kazOsTodayApi: callAuthenticatedKazOsToday_,
      kazOsInboxApi: callAuthenticatedKazOsInbox_,
      getLocationHistoryAuth: () => appAuthenticationState === "active_member"
        && activeMembershipContext?.role === "admin"
        ? firebaseAuthService.getAuthEnvelope(false) : null,
      kazOsV3DashboardApi: callAuthenticatedKazOsV3Dashboard_,
      kazOsV3InboxApi: callAuthenticatedKazOsV3Inbox_,
      kazOsDevelopmentMetricsApi: callAuthenticatedKazOsDevelopmentMetrics_,
      kazOsContextApi: callAuthenticatedKazOsContext_,
      kazOsAiEngineApi: callAuthenticatedKazOsAiEngine_,
      kazOsAiObservationApi: callAuthenticatedKazOsAiObservation_,
      kazOsAiProgressStatusApi: callAuthenticatedKazOsAiProgressStatus_,
      kazOsOverviewApi: callAuthenticatedKazOsOverview_,
      aiRoutinesApi: callAuthenticatedAiRoutines_,
      kazOsAutonomousWorkApi: callAuthenticatedKazOsAutonomousWork_,
      kazOsAutonomousReviewApi: callAuthenticatedKazOsAutonomousReview_,
      kazOsInboxAnswerApi: callAuthenticatedKazOsInboxAnswer_,
      healthApi: callAuthenticatedHealth_,
      familyScheduleApi: callAuthenticatedFamilySchedule_,
      matchVideosApi: callAuthenticatedMatchVideos_,
      matchVideoLinkApi: callAuthenticatedMatchVideoLink_,
      matchVideoThumbnailApi: callAuthenticatedMatchVideoThumbnail_,
      studySapuriApi: callAuthenticatedStudySapuri_,
      studyRewardApi: callAuthenticatedStudyReward_,
      familyHealthApi: callAuthenticatedFamilyHealth_,
      familyWorksApi: callAuthenticatedFamilyWorks_,
      dailyStudyApi: callAuthenticatedDailyStudy_,
      studyPhotoApi: callAuthenticatedStudyPhoto_,
      shoppingApi: callAuthenticatedShopping_,
      nurseOkanCommentApi: callNurseOkanComment_,
      petHealthApi: callAuthenticatedPetHealth_,
      petHealthDashboardCache: petHealthDashboardCacheFacade_(),
      financeSession: {
        async idToken() {
          if (!isViewAllowed_("finance")) return null;
          const auth = await firebaseAuthService?.getAuthEnvelope(false);
          return isViewAllowed_("finance") ? auth?.idToken || null : null;
        },
        denied: () => void refreshMembershipFeatures_?.("forbidden"),
      },
      memberAccessApi: (action, payload) => {
        if (!isViewAllowed_("member-access")) throw createHomeControlError("FORBIDDEN");
        return callHomeControlApi({ ...payload, action });
      },
    },
  }));
  if (/^#kaz-os(?:\/|$)/.test(globalThis.location?.hash || "")) activeView = "kaz-os";
  const restoredView = consumeViewAfterControllerChange_();
  if (restoredView) activeView = restoredView;
  if ((globalThis.location?.hash === "#family-schedules"
      || new URLSearchParams(globalThis.location?.search || "").get("familyScheduleSignage") === "1")
      && isViewAllowed_("family-schedules")) activeView = "family-schedules";
  if (globalThis.location?.hash === "#match-videos" && isViewAllowed_("match-videos")) activeView = "match-videos";
  if (globalThis.location?.hash === "#study-sapuri" && isViewAllowed_("study-sapuri")) activeView = "study-sapuri";
  if (globalThis.location?.hash === "#study-reward" && isViewAllowed_("study-reward")) activeView = "study-reward";
  if (globalThis.location?.hash === "#family-health" && isViewAllowed_("family-health")) activeView = "family-health";
  if (globalThis.location?.hash === "#family-works" && isViewAllowed_("family-works")) activeView = "family-works";
  if (globalThis.location?.hash === "#daily-study" && isViewAllowed_("daily-study")) activeView = "daily-study";
  if (globalThis.location?.hash === "#shopping" && isViewAllowed_("shopping")) activeView = "shopping";
  if (globalThis.location?.hash === "#location-history" && isViewAllowed_("location-history")) activeView = "location-history";
  if (globalThis.PALURUFinance?.isFinanceHash(globalThis.location?.hash) && isViewAllowed_("finance")) activeView = "finance";
  const featureHash = globalThis.location?.hash?.slice(1);
  if (["member-access", "ai-routines", "bus", "nurse-okan", "popio-health"].includes(featureHash) && isViewAllowed_(featureHash)) activeView = featureHash;
  if (globalThis.PALURUNotifications?.isLaunchTarget() && isViewAllowed_("notifications")) activeView = "notifications";
  const initialViewLoad = switchView(activeView);
  void scheduleAuthenticatedBackgroundReads_(membershipContext, initialViewLoad);
  return initialViewLoad;
};

window.addEventListener("load", () => {
  initializeAuthenticatedPwa();
});

if (typeof document.addEventListener === "function") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void refreshMembershipFeatures_?.("visible");
      if (normalPwaInitialized) loadNotificationCandidates({ force: true });
    }
  });
}

function updateServiceWorker(registration) {
  if (registration.waiting) {
    debugLog("[Paruru] Service Worker waiting on load");
    activateWaitingServiceWorker(registration.waiting);
  }

  registration.addEventListener("updatefound", () => {
    debugLog("[Paruru] Service Worker updatefound");
    const newWorker = registration.installing;
    logServiceWorkerState(registration);
    if (!newWorker) {
      return;
    }

    newWorker.addEventListener("statechange", () => {
      debugLog("[Paruru] Service Worker installing state", newWorker.state);
      logServiceWorkerState(registration);
      if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
        activateWaitingServiceWorker(newWorker);
      }
    });
  });
}

function activateWaitingServiceWorker(worker) {
  debugLog("[Paruru] Service Worker skip waiting requested");
  worker.postMessage({ type: "SKIP_WAITING" });
}

function logServiceWorkerState(registration) {
  debugLog("[Paruru] Service Worker state", {
    installing: registration.installing?.state || null,
    waiting: registration.waiting?.state || null,
    active: registration.active?.state || null,
    controlled: Boolean(navigator.serviceWorker.controller),
  });
}

function debugLog(...args) {
  if (DEBUG) {
    console.log(...args);
  }
}

categoryInput.addEventListener("change", () => {
  categoryExplicitlySelected = Boolean(categoryInput.value);
});

priorityInputs.forEach((input) => {
  input.addEventListener("change", () => {
    priorityExplicitlySelected = Boolean(input.checked && input.value);
  });
});

memoInput.addEventListener("input", () => {
  homeShoppingDraft = null;
  if (homeShareShopping) homeShareShopping.hidden = true;
  if (pendingHomeInputIntentConfirmation) {
    hideHomeInputIntentConfirmation();
  }
  if (activeView !== "home" || isSubmitting) {
    return;
  }

  setParuruSpeech(memoInput.value.trim() ? "typing" : "idle");
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
});

askPaluruButton.addEventListener("click", async () => {
  await submitHomeInput("consult");
});

saveToPaluruButton.addEventListener("click", async () => {
  await submitHomeInput("register");
});

homeShareShopping?.addEventListener("click", () => openShoppingDraft(homeShoppingDraft));
inboxShareShopping?.addEventListener("click", () => {
  if (normalizeType(editType.value) !== "shopping") return;
  const draft = { title: editTitle.value, dueDate: buildEditUpdatePayload({dueDate: originalEditDueDate}).dueDate };
  if (!draft.title.trim() || !isViewAllowed_("shopping")) return;
  detailDialog.close();
  return openShoppingDraft(draft);
});

async function openShoppingDraft(item) {
  if (!item || !isViewAllowed_("shopping")) return;
  const name = String(item.title || "").trim();
  if (!name || Array.from(name).length > 60) return;
  const input = document.querySelector('#shoppingAdd input[name="name"]');
  const due = document.querySelector('#shoppingAdd input[name="due_date"]');
  if (!input || !due) return;
  const member = activeMembershipContext?.memberUserId;
  await switchView("shopping");
  if (member !== activeMembershipContext?.memberUserId || !isViewAllowed_("shopping")) return;
  document.querySelector("#shoppingAdd").reset();
  input.value = name;
  due.value = normalizeDateInputValue(item.dueDate);
  const details = due.closest("details");
  if (details) details.open = Boolean(due.value);
  input.focus();
}

homeIntentConfirmSwitch.addEventListener("click", async () => {
  const pending = pendingHomeInputIntentConfirmation;
  if (!pending) return;
  hideHomeInputIntentConfirmation();
  if (pending.shopping) {
    if (pending.shopping.items.length) await submitHomeShopping(pending.memo, pending.shopping);
    else memoInput.focus();
    return;
  }
  await submitHomeInput(pending.suggestedRoute, { memo: pending.memo, intentConfirmed: true });
});

homeIntentConfirmKeep.addEventListener("click", async () => {
  const pending = pendingHomeInputIntentConfirmation;
  if (!pending) return;
  hideHomeInputIntentConfirmation();
  if (pending.shopping?.remainder) {
    memoInput.focus();
    return;
  }
  await submitHomeInput(pending.selectedRoute, { memo: pending.memo, intentConfirmed: true });
});

homeIntentConfirmCancel.addEventListener("click", () => {
  hideHomeInputIntentConfirmation();
});

renderHomeInputActionButtons();

async function submitHomeInput(route, options = {}) {
  if (isSubmitting) {
    return;
  }

  const memo = String(options.memo || memoInput.value || "").trim();
  if (!memo) {
    setParuruState("empty", { showStatus: true });
    memoInput.focus();
    return;
  }

  const selectedRoute = route === "register" ? "register" : "consult";
  if (selectedRoute === "register" && !options.intentConfirmed) {
    const previous = pendingHomeShopping;
    if (previous?.legacyUnconfirmed && previous.member === activeMembershipContext?.memberUserId &&
        (memo === previous.memo || memo === previous.plan.remainder)) {
      showMessage("買い物は登録済みや。残りは保存結果を確認できんかったから、受信箱を確認してな。", "error");
      return;
    }
    const shopping = planHomeShopping(memo);
    if (shopping) {
      if (shopping.confirm && !(previous?.memo === memo && previous?.member === activeMembershipContext?.memberUserId)) {
        renderHomeInputIntentConfirmation({ memo, selectedRoute, suggestedRoute: "register", shopping });
      } else if (shopping.items.length) {
        await submitHomeShopping(memo, shopping);
      }
      return;
    }
  }
  if (!options.intentConfirmed) {
    const intent = classifyHomeInputIntent(memo);
    const suggestedRoute = getSuggestedHomeInputRoute(intent);
    if (suggestedRoute && suggestedRoute !== selectedRoute) {
      renderHomeInputIntentConfirmation({ memo, selectedRoute, suggestedRoute });
      return;
    }
  }

  if (selectedRoute === "register") {
    await savePaluruMemo(memo);
    return;
  }
  await routePaluruRequest(memo);
}

function classifyHomeInputIntent(memo) {
  const value = String(memo || "").trim();
  if (!value) return HOME_INPUT_INTENTS.AMBIGUOUS;
  if (isCalendarWriteRequest(value) || isRegisterLikelyHomeInput(value)) return HOME_INPUT_INTENTS.REGISTER_LIKELY;
  if (isConsultLikelyHomeInput(value)) return HOME_INPUT_INTENTS.CONSULT_LIKELY;
  return HOME_INPUT_INTENTS.AMBIGUOUS;
}

function parseHomeShoppingAddition(text) {
  const value = text.normalize("NFKC").trim();
  const explicit = /^買い物リスト(?:に|へ)\s*(.+?)(?:を)?(?:追加(?:して)?|入れて|入れといて|登録(?:して)?)$/.exec(value);
  const request = /^(.+?)(?:を)?(?:買って(?:きて|おいて)?(?:ください)?|買っといて|買う)$/.exec(value);
  const match = explicit || request;
  if (!match || /[?？「」『』]|(?:と言|って言|かも|なら|らしい|不要|予定|タスク|メモ|リマインダー|カレンダー|登録|追加|買って|今日|明日|までに|帰りに|ついでに)/.test(match[1])) return null;
  const names = match[1].split(/[、,・]|(?<=[ァ-ヶ一-龯a-z0-9])と(?=[ァ-ヶ一-龯a-z0-9])/i);
  const items = names.map(part => {
    const trimmed = part.trim();
    const amount = /^(.+?)\s*(\d+)\s*(個|本|パック|袋|枚|箱|斤|束|缶|玉|kg|g|ml|l)$/i.exec(trimmed);
    return { name: amount ? amount[1].trim() : trimmed, quantity: amount ? Number(amount[2]) : 1, unit: amount?.[3] || "" };
  });
  if (items.length > 8 || items.some(item => !/^[\p{L}\p{N}ー々 .%+()-]{1,60}$/u.test(item.name) ||
      /^(?:これ|それ|あれ|何か|もの|全部)$/.test(item.name) || item.quantity < 1 || item.quantity > 999)) return null;
  return { items, confirm: !explicit && value.endsWith("買う") };
}

function planHomeShopping(memo) {
  if (/[「」『』]/.test(memo)) return null;
  const clauses = memo.trim().replace(/[。！!]+$/, "").split(/[。；;\n]+|(?<=買って|買っといて|買ってきて|買っておいて|買ってください|追加|登録)[、,，]/u);
  const items = [];
  const rest = [];
  let confirm = false;
  for (const part of clauses.map(value => value.trim()).filter(Boolean)) {
    const shopping = parseHomeShoppingAddition(part);
    if (shopping) {
      items.push(...shopping.items);
      confirm ||= shopping.confirm;
    } else {
      rest.push(part);
    }
  }
  if (items.length && items.length <= 8 && rest.every(part => classifyHomeInputIntent(part) === HOME_INPUT_INTENTS.REGISTER_LIKELY &&
      !/買い物リスト|買って|買っといて|買う/.test(part))) {
    return { items, remainder: rest.join("。"), confirm: confirm || rest.length > 0 };
  }
  if (items.length || /^買い物リスト(?:に|へ)|(?:買って(?:きて|おいて)?(?:ください)?|買っといて|買う)[？?。！!]*$/.test(memo)) {
    return { items: [], remainder: items.length || clauses.length > 1 ? memo : "", confirm: true };
  }
  return null;
}

async function submitHomeShopping(memo, plan) {
  if (isSubmitting) return;
  const member = activeMembershipContext?.memberUserId;
  if (!member || !isViewAllowed_("shopping")) {
    showMessage("家族の買い物リストに登録できるアカウントで開いてな。", "error");
    return;
  }
  if (pendingHomeShopping?.memo !== memo || pendingHomeShopping?.member !== member) {
    pendingHomeShopping = { memo, plan, member, requestId: createUuid(), startedAt: Date.now() };
  }
  const pending = pendingHomeShopping;
  if (Date.now() - pending.startedAt >= 47 * 60 * 60 * 1000) {
    showMessage("前回の結果を買い物リストで確認してな。", "error");
    return;
  }
  setSending(true, "買い物リストに登録中…", "save");
  memoInput.readOnly = true;
  let shoppingMessage;
  try {
    const result = await callAuthenticatedShopping_({ action: "add", items: plan.items }, pending.requestId);
    if (!Array.isArray(result?.items) || !Number.isInteger(result.changed) || !Number.isInteger(result.duplicates)) throw new Error("SHOPPING_INVALID_RESPONSE");
    shoppingMessage = `買い物リストに${result.changed}件登録したで。` + (result.duplicates ? ` 登録済み${result.duplicates}件の数量はそのままや。` : "");
  } catch (error) {
    showMessage("買い物リストへの登録結果を確認できんかった。入力を残したで。", "error");
    return;
  } finally {
    memoInput.readOnly = false;
    setSending(false);
  }
  if (pendingHomeShopping !== pending || activeMembershipContext?.memberUserId !== member || !isViewAllowed_("shopping")) return;
  if (!plan.remainder) {
    pendingHomeShopping = null;
    memoInput.value = "";
    showMessage(shoppingMessage, "success");
    return;
  }
  // Leave only the legacy portion in the composer before invoking its existing save.
  // Its API has no replay key, so an unconfirmed response must not be retried here.
  memoInput.value = plan.remainder;
  pending.legacyUnconfirmed = true;
  if (await savePaluruMemo(plan.remainder)) {
    pendingHomeShopping = null;
    showMessage(`${shoppingMessage} ${message.textContent}`, "success");
  } else {
    showMessage(`${shoppingMessage} 残りは保存結果を確認できんかったから、受信箱を確認してな。`, "error");
  }
}

function isRegisterLikelyHomeInput(value) {
  // A Today aggregate question may contain "やること".  It remains a
  // consultation when the existing consultation signals make that clear;
  // explicit registration wording keeps the existing registration flow.
  const todayAggregateConsult = isTodayParuruQuery(value) && isConsultLikelyHomeInput(value);
  return isExplicitAgentMemoRequest(value)
    || CALENDAR_IMPLICIT_WRITE_PATTERN.test(value)
    || /(?:タスク|リマインダー|買い物|メモ|予定|スケジュール|カレンダー).*(?:登録|追加|入れて|入れといて|作成|保存|残して)|(?:登録|追加|入れて|入れといて|作成|保存|残して).*(?:タスク|リマインダー|買い物|メモ|予定|スケジュール|カレンダー)/.test(value)
    || (!todayAggregateConsult && /(?:買う|購入|提出|持っていく|やること)/.test(value));
}

function isConsultLikelyHomeInput(value) {
  return isAutomationControlRequest(value) || isAirconOperationRequest(value) ||
    isLegacyHomeAgentPriorityQuery(value) || isCalendarReadQuery(value) ||
    isAirconReadQuery(value) || isLikelyAgentChatQuery(value) || isLikelyHomeAgentQuery(value) ||
    /[？?]\s*$|(?:教えて|調べて|検索して|相談|確認して|どう|なに|何)/.test(value);
}

function getSuggestedHomeInputRoute(intent) {
  if (intent === HOME_INPUT_INTENTS.CONSULT_LIKELY) return "consult";
  if (intent === HOME_INPUT_INTENTS.REGISTER_LIKELY) return "register";
  return "";
}

function renderHomeInputIntentConfirmation(options) {
  const selectedRoute = options?.selectedRoute === "register" ? "register" : "consult";
  const suggestedRoute = options?.suggestedRoute === "register" ? "register" : "consult";
  pendingHomeInputIntentConfirmation = {
    memo: String(options?.memo || ""),
    selectedRoute,
    suggestedRoute,
    shopping: options?.shopping,
  };
  const shopping = options?.shopping;
  if (shopping) {
    const products = shopping.items.map(item => item.name + (item.unit || item.quantity > 1 ? ` ${item.quantity}${item.unit}` : "")).join("、");
    homeIntentConfirmMessage.textContent = shopping.items.length
      ? `家族の買い物リストに「${products}」を登録する？${shopping.remainder ? ` 残りは今までの登録先へ「${shopping.remainder}」を送るで。` : ""}`
      : "買い物リストに入れる商品を特定できんかった。商品名とほかの登録内容を分けて書いてな。";
    homeIntentConfirmSwitch.textContent = shopping.items.length ? (shopping.remainder ? "分けて登録する" : "買い物リストへ登録") : "入力を見直す";
    homeIntentConfirmKeep.textContent = shopping.remainder ? "登録せず戻る" : "いつもの登録先へ";
    homeIntentConfirm.classList.remove("is-hidden");
    revealPanelIfNeeded(homeIntentConfirm);
    return;
  }
  const isRegisterSuggestion = suggestedRoute === "register";
  homeIntentConfirmMessage.textContent = isRegisterSuggestion
    ? "登録する内容っぽいで。予定やタスクとして登録する？"
    : "これは相談したら、今ここで答えられそうやで。";
  homeIntentConfirmSwitch.textContent = HOME_INPUT_ACTIONS[suggestedRoute].label;
  homeIntentConfirmKeep.textContent = selectedRoute === "consult" ? "💬 相談のまま進む" : "📝 登録のまま進む";
  homeIntentConfirm.classList.remove("is-hidden");
  revealPanelIfNeeded(homeIntentConfirm);
}

function hideHomeInputIntentConfirmation() {
  pendingHomeInputIntentConfirmation = null;
  homeIntentConfirm.classList.add("is-hidden");
}

function renderHomeInputActionButtons(sendingRoute = "") {
  ["consult", "register"].forEach((route) => {
    const action = HOME_INPUT_ACTIONS[route];
    const button = route === "consult" ? askPaluruButton : saveToPaluruButton;
    const hint = route === "consult" ? consultActionHint : registerActionHint;
    const isSendingRoute = sendingRoute === route;
    button.textContent = isSendingRoute ? action.sendingLabel : action.label;
    button.setAttribute("aria-label", action.label + "。" + action.hint);
    hint.textContent = action.hint;
  });
}

async function routePaluruRequest(memo) {
  if (isAutomationControlRequest(memo)) {
    await submitAgentChatQuery(memo, { purpose: "automation-action" });
    return;
  }

  if (isAirconOperationRequest(memo)) {
    await submitAgentChatQuery(memo, { purpose: "aircon-action" });
    return;
  }

  // Weather, including umbrella questions, is the Phase 1A Tool Calling domain.
  // School and Lunch remain on the legacy HomeAgent path until their migration.
  if (isLegacyHomeAgentPriorityQuery(memo) && !isWeatherQuery(memo)) {
    await submitHomeAgentQuery(memo);
    return;
  }

  const calendarWriteRequest = isCalendarWriteRequest(memo);

  if (calendarWriteRequest) {
    await submitAgentChatQuery(memo, { purpose: "calendar-write-guidance" });
    return;
  }

  if (isTodayParuruQuery(memo)) {
    await submitAgentChatQuery(memo, { purpose: "today-paruru" });
    return;
  }

  if (isCalendarReadQuery(memo)) {
    await submitAgentChatQuery(memo, { purpose: "calendar" });
    return;
  }

  if (isAirconReadQuery(memo)) {
    await submitAgentChatQuery(memo, { purpose: "home-read" });
    return;
  }

  if (isRoomTemperatureReadQuery(memo)) {
    await submitAgentChatQuery(memo, { purpose: "home-read" });
    return;
  }

  if (isWeatherQuery(memo)) {
    await submitAgentChatQuery(memo, { purpose: "weather" });
    return;
  }

  if (isLikelyAgentChatQuery(memo)) {
    await submitAgentChatQuery(memo, { purpose: "home-read" });
    return;
  }

  await submitAgentChatQuery(memo, { purpose: "general" });
}

async function savePaluruMemo(memoOverride = "") {
  if (isSubmitting) {
    return;
  }

  const memo = String(memoOverride || memoInput.value || "").trim();
  if (!memo) {
    setParuruState("empty", { showStatus: true });
    memoInput.focus();
    return;
  }

  const payload = buildCreateWithAIPayload(memo);

  setSending(true, "ぱるるが整理中…", "save");
  setParuruState("sending");
  showMessage(PARURU_STATES.sending.line, "");

  let saved = false;
  try {
    const result = await saveMemo(payload);
    saved = true;
    form.reset();
    categoryInput.value = "";
    resetExplicitSelectionState();
    showSuccessResult(result);
    await loadNotificationCandidates({ force: true });
    if (activeView === "inbox") {
      await loadInbox();
    }
  } catch (error) {
    setParuruState("error", { showStatus: true });
  } finally {
    setSending(false);
  }
  return saved;
}

navItems.forEach((item) => {
  item.addEventListener("click", () => switchView(item.dataset.targetView));
});

if (typeof document.addEventListener === "function") {
  document.addEventListener("paruru:view-request", async (event) => {
    const viewName = event && event.detail && event.detail.viewName;
    await switchView(viewName);
    const detail = event?.detail || {};
    if (detail.navigationId && activeView === viewName) setCurrentNavigation_(detail.navigationId);
    if (detail.openMemo) memoInput?.focus({ preventScroll: true });
    if (detail.openMemo || detail.anchorId) {
      const target = detail.openMemo ? homeMemoSection : document.getElementById(detail.anchorId);
      if (target && typeof target.scrollIntoView === "function") target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
}

refreshInboxButton.addEventListener("click", loadInboxView_);
[familyInboxFile, familyInboxSubjectMember, familyInboxNote, familyInboxSchoolPrint].filter(Boolean).forEach((input) => {
  input.addEventListener(input === familyInboxNote ? "input" : "change", () => {
    familyInboxPendingClientRequestId = "";
  });
});

familyInboxForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setFamilyInboxStatus_("", "");
  const file = familyInboxFile.files?.[0];
  if (!file) {
    setFamilyInboxStatus_("写真またはPDFを1件選んでな。", "error");
    return;
  }
  if (!FAMILY_INBOX_ALLOWED_MEDIA_TYPES.has(file.type)) {
    setFamilyInboxStatus_("JPEG・PNG・PDFだけ預かれるで。", "error");
    return;
  }
  const isSchoolPrint = familyInboxSchoolPrint?.checked === true;
  if (isSchoolPrint && file.type !== "application/pdf") {
    setFamilyInboxStatus_("学校プリント整理はPDFだけ選べるで。", "error");
    return;
  }
  if (file.size > FAMILY_INBOX_MAX_FILE_BYTES) {
    setFamilyInboxStatus_("ファイルは5MB以下にしてな。", "error");
    return;
  }
  if (!activeMembershipContext?.memberUserId || !familyInboxSubjectMember.value) {
    setFamilyInboxStatus_("家族情報を確認できませんでした。再読み込みしてな。", "error");
    return;
  }
  if (!familyInboxSubjectsReady || familyInboxSubjectMember.selectedOptions[0]?.disabled) {
    setFamilyInboxStatus_("登録できる家族を確認して、もう一度選んでな。", "error");
    return;
  }

  familyInboxSubmit.disabled = true;
  familyInboxSubmit.textContent = "アップロード中…";
  try {
    const base64 = await readFamilyInboxFileAsBase64_(file);
    if (!familyInboxPendingClientRequestId) familyInboxPendingClientRequestId = createUuid();
    const data = await callHomeControlApi({
      ...buildMemoCredentialPayload("familyInbox.submit"),
      ...(isSchoolPrint ? { documentType: "school_print" } : {}),
      clientRequestId: familyInboxPendingClientRequestId,
      subjectMemberId: familyInboxSubjectMember.value,
      userNote: familyInboxNote.value.trim(),
      file: { name: file.name, mediaType: file.type, base64 },
    });
    if (isSchoolPrint) {
      if (data.idempotency?.replayed && ["failed", "rejected"].includes(data.status)) {
        setFamilyInboxStatus_("同じ書類は登録済みやけど、処理に失敗してるで。管理者に確認してな。", "error");
        return;
      }
      setFamilyInboxStatus_(data.idempotency?.replayed ? "同じ書類はすでに預かってるで。" : "学校プリントを預かったで。処理を待ってるで。", "success");
    } else {
      const duplicateText = data.status === "duplicate" ? "（同じ内容を検知）" : "";
      setFamilyInboxStatus_(`預かったで。${data.inboxId} / ${data.status}${duplicateText}`, "success");
    }
    familyInboxPendingClientRequestId = "";
    familyInboxFile.value = "";
    familyInboxNote.value = "";
    if (isSchoolPrint && familyInboxSchoolPrint) familyInboxSchoolPrint.checked = false;
  } catch (error) {
    setFamilyInboxStatus_(familyInboxErrorMessage_(error?.code), "error");
  } finally {
    familyInboxSubmit.disabled = false;
    familyInboxSubmit.textContent = "預ける";
  }
});

familyInboxReviewList.addEventListener("click", (event) => {
  if (event.target.closest("[data-family-review-retry]")) {
    loadFamilyInboxReviews_();
    return;
  }
  const button = event.target.closest("[data-family-review-open]");
  if (button) openFamilyInboxReview_(button.dataset.familyReviewOpen || "");
});

familyInboxReviewCandidates.addEventListener("click", (event) => {
  const actionButton = event.target.closest("[data-family-review-action]");
  if (!actionButton) return;
  const card = actionButton.closest("[data-family-review-candidate]");
  const candidateId = card?.dataset.familyReviewCandidate || "";
  const candidate = activeFamilyInboxReview?.candidates?.find((item) => item.candidateId === candidateId);
  if (!candidate || !card) return;
  performFamilyInboxReviewAction_(actionButton.dataset.familyReviewAction || "", candidate, card);
});

function readFamilyInboxFileAsBase64_(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(createHomeControlError("INVALID_INPUT"));
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      if (comma < 0) {
        reject(createHomeControlError("INVALID_INPUT"));
        return;
      }
      resolve(result.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
}

function setFamilyInboxStatus_(text, state) {
  familyInboxStatus.textContent = String(text || "");
  familyInboxStatus.classList.toggle("is-error", state === "error");
  familyInboxStatus.classList.toggle("is-success", state === "success");
}

function familyInboxErrorMessage_(code) {
  const normalized = String(code || "");
  if (normalized === "DUPLICATE_REQUEST") return "同じ書類が別のメモなどで登録済みやで。内容を確認してな。";
  if (["INVALID_INPUT", "UNSUPPORTED_MEDIA_TYPE", "FILE_TOO_LARGE", "INVALID_FILE_SIGNATURE", "INVALID_MEMBER"].includes(normalized)) return "ファイルか対象の家族を確認して、もう一度送ってな。";
  if (normalized === "FORBIDDEN") return "この端末では送信できません。端末登録を確認してな。";
  if (normalized === "CONFIGURATION_ERROR") return "保存先の準備がまだできていません。管理者に確認してな。";
  return "いま保存できませんでした。時間をおいて、同じファイルをもう一度送ってな。";
}

async function listFamilyInboxReviews_() {
  return callHomeControlApi({ ...buildMemoCredentialPayload("familyInbox.listReviews") });
}

async function getFamilyInboxReview_(inboxId) {
  return callHomeControlApi({ ...buildMemoCredentialPayload("familyInbox.getReview"), inboxId: String(inboxId || "") });
}

async function updateFamilyInboxCandidate_(candidate, payload, reviewNote) {
  return callHomeControlApi({
    ...buildMemoCredentialPayload("familyInbox.updateCandidate"),
    inboxId: activeFamilyInboxReview?.inboxId || "",
    candidateId: candidate.candidateId,
    revision: candidate.revision,
    reviewRequestId: createUuid(),
    payload,
    reviewNote: String(reviewNote || "").trim(),
  });
}

async function approveFamilyInboxCandidate_(candidate, reviewNote) {
  return callHomeControlApi({
    ...buildMemoCredentialPayload("familyInbox.approveCandidate"),
    inboxId: activeFamilyInboxReview?.inboxId || "",
    candidateId: candidate.candidateId,
    revision: candidate.revision,
    reviewRequestId: createUuid(),
    reviewNote: String(reviewNote || "").trim(),
  });
}

async function rejectFamilyInboxCandidate_(candidate, reviewReason, reviewNote) {
  return callHomeControlApi({
    ...buildMemoCredentialPayload("familyInbox.rejectCandidate"),
    inboxId: activeFamilyInboxReview?.inboxId || "",
    candidateId: candidate.candidateId,
    revision: candidate.revision,
    reviewRequestId: createUuid(),
    reviewReason: String(reviewReason || "").trim(),
    reviewNote: String(reviewNote || "").trim(),
  });
}

inboxList.addEventListener("click", (event) => {
  if (event.target.closest("[data-inbox-retry]")) {
    loadInbox();
    return;
  }

  const card = event.target.closest(".inbox-card");
  if (!card) {
    return;
  }

  openDetail(card.dataset.id);
});

editForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const id = editId.value;
  const memo = editMemo.value.trim();
  if (!memo) {
    setParuruState("empty", { showStatus: true });
    editMemo.focus();
    return;
  }

  try {
    await updateInboxItem(id, buildEditUpdatePayload({
      title: editTitle.value.trim() || memo.slice(0, 20),
      memo,
      category: editCategory.value,
      priority: editPriority.value,
      type: editType.value,
      status: editStatus.value,
    }));
  } catch (error) {
    debugLog("[Paruru] edit update failed", error?.message || error);
    setParuruState("error", { showStatus: true });
    return;
  }

  detailDialog.close();
  try {
    const inboxLoaded = await loadInbox({ quiet: true });
    if (!inboxLoaded) throw new Error("INBOX_REFRESH_FAILED");
    await loadNotificationCandidates({ force: true, throwOnError: true });
  } catch (error) {
    debugLog("[Paruru] edit refresh failed", error?.message || error);
    showMessage("保存はできたけど、一覧の更新に失敗したで。", "error");
    return;
  }
  setParuruState("success", { showStatus: true });
});

editType.addEventListener("change", updateEditFormVisibility);
editShoppingTiming.addEventListener("change", () => {
  shoppingTimingTouched = true;
  updateEditFormVisibility();
});
editDueDate.addEventListener("change", () => {
  if (normalizeType(editType.value) === "shopping" && editShoppingTiming.value === "custom") {
    shoppingTimingTouched = true;
  }
});

doneButton.addEventListener("click", async () => {
  const id = editId.value;
  try {
    await updateInboxItem(id, { status: "Done" });
  } catch (error) {
    debugLog("[Paruru] complete update failed", error?.message || error);
    setParuruState("error");
    showMessage(buildInboxUpdateFailureMessage_(error), "error");
    return;
  }

  detailDialog.close();
  try {
    const inboxLoaded = await loadInbox({ quiet: true });
    if (!inboxLoaded) throw new Error("INBOX_REFRESH_FAILED");
    await loadNotificationCandidates({ force: true, throwOnError: true });
  } catch (error) {
    debugLog("[Paruru] complete refresh failed", error?.message || error);
    showMessage("完了できたけど、一覧の更新に失敗したで。", "error");
    return;
  }
  setParuruState("done", { showStatus: true });
});

deleteButton.addEventListener("click", () => {
  setParuruState("deleteConfirm", { showStatus: true });
  deleteDialog.showModal();
});

confirmDeleteButton.addEventListener("click", async () => {
  await deleteInboxItem(editId.value);
  deleteDialog.close();
  detailDialog.close();
  await loadInbox({ quiet: true });
  await loadNotificationCandidates({ force: true });
  setParuruState("deleted", { showStatus: true });
});

homeFollowupSubmit.addEventListener("click", () => submitFollowupAnswer("home"));
detailFollowupSubmit.addEventListener("click", () => submitFollowupAnswer("detail"));
homeFollowupLater.addEventListener("click", () => hideFollowupPanel("home"));
detailFollowupLater.addEventListener("click", () => hideFollowupPanel("detail"));
homeFollowup.addEventListener("click", (event) => handleFollowupPanelClick(event, "home"));
detailFollowup.addEventListener("click", (event) => handleFollowupPanelClick(event, "detail"));
homeCalendarSubmit.addEventListener("click", () => submitCalendarSync("home"));
detailCalendarSubmit.addEventListener("click", () => submitCalendarSync("detail"));
homeCalendarLater.addEventListener("click", () => hideCalendarSyncPanel("home"));
detailCalendarLater.addEventListener("click", () => hideCalendarSyncPanel("detail"));
refreshNotificationsButton.addEventListener("click", () => loadNotificationCandidates({ force: true }));
todayParuruList.addEventListener("click", (event) => {
  if (event.target.closest("[data-notification-refresh]")) {
    loadNotificationCandidates({ force: true });
    return;
  }

  const item = event.target.closest("[data-notification-id]");
  if (!item) {
    return;
  }
  if (item.dataset.healthAction === "daily" && item.dataset.healthSlot) {
    const navigation = resolveHealthTaskNavigation_(item.dataset.healthSlot);
    if (navigation) switchView("nurse-okan", navigation);
    return;
  }
  openNotificationDetail(item.dataset.notificationId);
});
todayParuruAllButton.addEventListener("click", () => switchView("inbox"));
homeAgentRetryButton.addEventListener("click", () => {
  if (isSubmitting || !pendingHomeAgentRetry) {
    return;
  }
  if (pendingHomeAgentRetry.type === "agentChat") {
    submitAgentChatQuery(pendingHomeAgentRetry.message, { request: pendingHomeAgentRetry });
    return;
  }
  if (pendingHomeAgentRetry.type === "homeAgent") {
    submitHomeAgentQuery(pendingHomeAgentRetry.message, { clientRequestId: pendingHomeAgentRetry.clientRequestId });
  }
});
homeAgentCloseButton.addEventListener("click", hideHomeAgentCard);
homeAgentCard.addEventListener("click", (event) => {
  if (event.target.closest("[data-home-agent-action-unconnected]")) {
    const confirmPanel = homeAgentContent.querySelector("[data-home-agent-confirm]");
    if (confirmPanel && !confirmPanel.querySelector(".home-agent-info")) {
      confirmPanel.insertAdjacentHTML("beforeend", `<p class="home-agent-info">実操作はまだ準備中やで。</p>`);
    }
    setParuruSpeech("idle", "実操作はまだ準備中やで。");
    return;
  }

  if (event.target.closest("[data-home-agent-action-execute]")) {
    executePendingHomeAgentAction();
    return;
  }

  const signageButton = event.target.closest("[data-home-agent-signage]");
  if (signageButton) {
    renderSignageConfirmation(signageButton.dataset.homeAgentSignage || "");
    return;
  }

  const actionButton = event.target.closest("[data-home-agent-action]");
  if (actionButton) {
    renderHomeAgentActionConfirmation(parseHomeAgentActionCandidate(actionButton.dataset.homeAgentAction || ""));
    return;
  }

  if (event.target.closest("[data-home-agent-confirm-close]")) {
    cancelPendingHomeAgentAction();
  }
});

profileForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  userProfile = saveUserProfileFromForm();
  renderProfileForm();
  showMessage(formatParuruLine_(PARURU_MESSAGES.action.profileSaved), "success");
  await loadNotificationCandidates({ force: true });
});

document.querySelectorAll("[data-close-dialog]").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelector(`#${button.dataset.closeDialog}`)?.close();
  });
});

async function switchView(viewName) {
  const options = arguments[1] || {};
  const resolvedView = normalizeAllowedView_(viewName);
  if (!resolvedView) return;
  activeView = resolvedView;
  globalThis.PALURUNotifications?.setActive(resolvedView === "notifications");
  if (resolvedView !== "match-videos") document.dispatchEvent(new CustomEvent("match-videos:closed"));
  if (resolvedView !== "family-works") document.dispatchEvent(new CustomEvent("family-works:closed"));
  if (resolvedView !== "finance") document.dispatchEvent(new CustomEvent("finance:closed"));
  const standaloneHashes = ["family-schedules", "shopping", "location-history", "match-videos", "study-sapuri", "study-reward", "family-health", "family-works", "daily-study", "notifications", "member-access", "ai-routines", "bus", "nurse-okan", "popio-health"];
  const currentHash = globalThis.location?.hash?.slice(1);
  if (standaloneHashes.includes(resolvedView) || standaloneHashes.includes(currentHash)
      || (resolvedView !== "finance" && globalThis.PALURUFinance?.isFinanceHash(globalThis.location?.hash))
      || ["infection", "ecocute", "cashflow"].includes(currentHash)) {
    const hash = standaloneHashes.includes(resolvedView) ? "#" + resolvedView : "";
    globalThis.history?.replaceState?.(globalThis.history?.state ?? null, "", `${globalThis.location?.pathname || ""}${globalThis.location?.search || ""}${hash}`);
  }
  if (resolvedView !== "kaz-os" && /^#kaz-os(?:\/|$)/.test(String(globalThis.location?.hash || ""))) {
    const cleanUrl = `${globalThis.location?.pathname || ""}${globalThis.location?.search || ""}` || "./";
    globalThis.history?.replaceState?.(globalThis.history?.state ?? null, "", cleanUrl);
  }
  try { globalThis.PALURUBus?.setActive(resolvedView === "bus"); } catch { /* Keep Bus failures inside its view. */ }
  try { globalThis.PALURUBusHub?.setActive(resolvedView === "bus"); } catch { /* Keep Hub failures inside its view. */ }
  try { globalThis.PALURUBusHomeRoute?.setActive(resolvedView === "bus"); } catch { /* Keep Route decision failures inside Bus. */ }
  views.forEach((view) => {
    const allowed = isViewAllowed_(view.dataset.view);
    view.hidden = !allowed;
    view.classList.toggle("is-active", allowed && view.dataset.view === resolvedView);
  });
  navItems.forEach((item) => item.classList.toggle("is-active", item.dataset.targetView === resolvedView));
  setCurrentNavigation_(resolvedView === "kaz-os"
    ? `kaz-${String(globalThis.location?.hash || "").split("/")[1] || "today"}`
    : resolvedView);
  showMessage("", "");

  if (resolvedView === "notifications") {
    window.scrollTo({ top: 0, behavior: "instant" });
    return;
  }
  if (resolvedView === "settings" && typeof CustomEvent === "function") {
    refreshBuildVersion_();
    document.dispatchEvent(new CustomEvent("paruru:settings-opened"));
  }
  if (resolvedView === "location-history" && typeof CustomEvent === "function") {
    document.dispatchEvent(new CustomEvent("paruru:location-history-opened"));
    window.scrollTo({top: 0, behavior: "instant"});
    return;
  }
  if (resolvedView === "finance") {
    document.dispatchEvent(new CustomEvent("finance:opened"));
    return;
  }
  if (resolvedView === "member-access") {
    window.scrollTo({top: 0, behavior: "instant"});
    document.dispatchEvent(new CustomEvent("paruru:member-access-opened"));
    return;
  }
  if (resolvedView === "ai-routines") {
    window.scrollTo({top: 0, behavior: "instant"});
    document.dispatchEvent(new CustomEvent("paruru:ai-routines-opened"));
    return;
  }
  if (resolvedView === "match-videos") {
    const pending = [];
    document.dispatchEvent(new CustomEvent("match-videos:opened", {detail:{waitUntil(promise){pending.push(promise);}}}));
    await Promise.allSettled(pending);
    window.scrollTo({top:0,behavior:"instant"});
    return;
  }
  if (resolvedView === "study-sapuri") {
    const pending = [];
    document.dispatchEvent(new CustomEvent("study-sapuri:opened", {detail:{waitUntil(promise){pending.push(promise);}}}));
    await Promise.allSettled(pending);
    window.scrollTo({top:0,behavior:"instant"});
    return;
  }
  if (resolvedView === "study-reward") {
    const pending = [];
    document.dispatchEvent(new CustomEvent("study-reward:opened", { detail: { waitUntil(promise) { pending.push(promise); } } }));
    window.scrollTo({ top: 0, behavior: "instant" });
    await Promise.allSettled(pending);
    return;
  }
  if (resolvedView === "daily-study") {
    const pending = [];
    document.dispatchEvent(new CustomEvent("daily-study:opened", {detail:{waitUntil(promise){pending.push(promise);}}}));
    await Promise.allSettled(pending);
    window.scrollTo({top:0,behavior:"instant"});
    return;
  }
  if (resolvedView === "family-health" || resolvedView === "family-works") {
    const pending = [];
    document.dispatchEvent(new CustomEvent(resolvedView + ":opened", {detail:{waitUntil(promise){pending.push(promise);}}}));
    if (resolvedView === "family-works") window.scrollTo({top:0,behavior:"instant"});
    await Promise.allSettled(pending);
    if (resolvedView === "family-health") window.scrollTo({top:0,behavior:"instant"});
    return;
  }
  if (resolvedView === "family-schedules") {
    const pending = [];
    document.dispatchEvent(new CustomEvent("family-schedules:opened", {detail:{waitUntil(promise){pending.push(promise);}}}));
    await Promise.allSettled(pending);
    window.scrollTo({top:0,behavior:"instant"});
    return;
  }
  if (resolvedView === "shopping") {
    const pending = [];
    document.dispatchEvent(new CustomEvent("shopping:opened", {detail:{waitUntil(promise){pending.push(promise);}}}));
    await Promise.allSettled(pending);
    window.scrollTo({top:0,behavior:"instant"});
    return;
  }

  if (resolvedView === "kaz-os") {
    const initialReads = [];
    document.dispatchEvent(new CustomEvent("kaz-os:opened", {
      detail: {
        waitUntil(promise) {
          if (promise && typeof promise.then === "function") initialReads.push(Promise.resolve(promise));
        },
      },
    }));
    if (initialReads.length > 0) await Promise.allSettled(initialReads);
    return;
  }

  if (resolvedView === "inbox") {
    await loadInboxView_();
    return;
  }

  if (resolvedView === "home") {
    await loadNotificationCandidates();
  }

  if (resolvedView === "settings") {
    renderProfileForm();
  }

  if (resolvedView === "nurse-okan") {
    document.dispatchEvent(new CustomEvent("nurse-okan:opened", { detail: options || {} }));
  }

  if (resolvedView === "popio-health") {
    document.dispatchEvent(new CustomEvent("popio-health:opened", { detail: options || {} }));
  }

  setParuruState("normal");
}

async function loadInbox(options = {}) {
  if (!options.quiet) {
    setParuruState("loading");
    renderInboxLoading();
  }

  try {
    inboxItems = await fetchInboxItems();
    renderInboxList(inboxItems);
    if (inboxItems.length === 0) {
      setParuruState("inboxEmpty");
    } else if (!options.quiet) {
      setParuruState("normal");
    }
  } catch (error) {
    renderInboxError();
    setParuruState("error", { showStatus: true });
    return false;
  }

  return true;
}

async function loadInboxView_(options = {}) {
  const inboxLoaded = await loadInbox(options);
  await loadFamilyInboxSubjects_();
  await loadFamilyInboxReviews_();
  return inboxLoaded;
}

async function loadFamilyInboxSubjects_() {
  if (!hasMembershipCapability_("family.inbox.submit")) return;
  familyInboxSubjectsReady = false;
  try {
    const data = await callHomeControlApi({ ...buildMemoCredentialPayload("familyInbox.listSubjects") });
    if (!Array.isArray(data.subjects)) throw new Error("INVALID_SUBJECTS");
    const available = new Set(data.subjects.map((member) => String(member.memberUserId || "")));
    Array.from(familyInboxSubjectMember.options).forEach((option) => { option.disabled = !available.has(option.value); });
    familyInboxSubjectsReady = true;
  } catch (_) {
    setFamilyInboxStatus_("登録できる家族を確認できへんかった。受信箱を更新してな。", "error");
  }
}

async function loadFamilyInboxReviews_() {
  if (!canReviewFamilyInbox_()) {
    familyInboxReviews = [];
    familyInboxReviewSection.hidden = true;
    return true;
  }
  familyInboxReviewSection.hidden = false;
  familyInboxReviewCount.textContent = "…";
  familyInboxReviewList.innerHTML = `<div class="empty-state">確認待ちを読み込み中...</div>`;
  try {
    const data = await listFamilyInboxReviews_();
    familyInboxReviews = Array.isArray(data?.items) ? data.items : [];
    renderFamilyInboxReviewList_();
    return true;
  } catch (error) {
    familyInboxReviews = [];
    familyInboxReviewCount.textContent = "取得失敗";
    familyInboxReviewList.innerHTML = `
      <div class="empty-state inbox-error-state">
        <p>${escapeHtml(familyInboxReviewErrorMessage_(error?.code))}</p>
        <button type="button" class="secondary-button" data-family-review-retry>再読み込み</button>
      </div>
    `;
    return false;
  }
}

function canReviewFamilyInbox_() {
  return Array.isArray(activeMembershipContext?.capabilities) && activeMembershipContext.capabilities.includes("family.inbox.review");
}

function renderFamilyInboxReviewList_() {
  const pendingCount = familyInboxReviews.filter((item) => item.reviewStatus !== "reviewed").length;
  familyInboxReviewCount.textContent = `${pendingCount}件`;
  if (!familyInboxReviews.length) {
    familyInboxReviewList.innerHTML = `<div class="empty-state">いま確認待ちはないで。</div>`;
    return;
  }
  familyInboxReviewList.innerHTML = familyInboxReviews.map((item) => {
    const reviewed = item.reviewStatus === "reviewed";
    const memberLabel = familyInboxReviewMemberLabel_(item.subjectMemberId);
    if (item.reviewChannel === "pc") {
      const hasReviewData = Number(item.candidateCount) > 0;
      return `<article class="family-inbox-review-card"><div class="family-inbox-review-card-header"><div><h3>${escapeHtml(familyInboxReviewDocumentLabel_(item.candidateTypes))}</h3><p class="family-inbox-review-card-meta">${escapeHtml(memberLabel)}・確認対象 ${Number(item.candidateCount) || 0}件・${escapeHtml(formatFamilyInboxReviewDate_(item.receivedAt))}受付</p></div><span class="family-inbox-review-status">${hasReviewData ? (reviewed ? "確認済み" : "PCで確認") : "確認が必要"}</span></div><p>${hasReviewData ? "長い書類はPC Reviewで確認してな。" : "解析結果がないで。管理者に確認してな。"}</p></article>`;
    }
    return `
      <article class="family-inbox-review-card">
        <div class="family-inbox-review-card-header">
          <div>
            <h3>${escapeHtml(familyInboxReviewDocumentLabel_(item.candidateTypes))}</h3>
            <p class="family-inbox-review-card-meta">${escapeHtml(memberLabel)}・候補 ${Number(item.candidateCount) || 0}件・${escapeHtml(formatFamilyInboxReviewDate_(item.receivedAt))}受付</p>
          </div>
          <span class="family-inbox-review-status">${reviewed ? "確認済み" : "確認待ち"}</span>
        </div>
        <button type="button" class="${reviewed ? "secondary-button" : ""}" data-family-review-open="${escapeHtml(item.inboxId)}">${reviewed ? "内容を見る" : "確認する"}</button>
      </article>
    `;
  }).join("");
}

async function openFamilyInboxReview_(inboxId) {
  if (!/^inb_[0-9a-f]{32}$/i.test(String(inboxId || ""))) return;
  activeFamilyInboxReview = null;
  setFamilyInboxReviewDialogStatus_("読み込み中…", "");
  familyInboxReviewDocumentMeta.textContent = "";
  familyInboxReviewCandidates.innerHTML = `<div class="empty-state">候補を読み込み中...</div>`;
  familyInboxReviewDialog.showModal();
  try {
    activeFamilyInboxReview = await getFamilyInboxReview_(inboxId);
    renderFamilyInboxReviewDetail_();
    setFamilyInboxReviewDialogStatus_(activeFamilyInboxReview.reviewStatus === "reviewed" ? "このプリントは確認済みやで。" : `このプリントから${activeFamilyInboxReview.candidates.length}件見つけたで。`, "success");
  } catch (error) {
    familyInboxReviewCandidates.innerHTML = `<div class="empty-state inbox-error-state">候補を表示できませんでした。</div>`;
    setFamilyInboxReviewDialogStatus_(familyInboxReviewErrorMessage_(error?.code), "error");
  }
}

function renderFamilyInboxReviewDetail_() {
  const review = activeFamilyInboxReview;
  if (!review) return;
  familyInboxReviewDocumentMeta.textContent = `${familyInboxReviewMemberLabel_(review.subjectMemberId)}・${review.document?.originalName || "学校プリント"}・${formatFamilyInboxReviewDate_(review.document?.receivedAt)}`;
  familyInboxReviewCandidates.innerHTML = review.candidates.map((candidate, index) => familyInboxReviewCandidateHtml_(candidate, index)).join("");
}

function familyInboxReviewCandidateHtml_(candidate, index) {
  const summary = familyInboxReviewCandidateSummary_(candidate);
  const pending = candidate.reviewStatus === "pending";
  const stateLabel = candidate.reviewStatus === "approved" ? "承認済み" : candidate.reviewStatus === "rejected" ? "却下済み" : "確認待ち";
  const notice = familyInboxReviewNoticeHtml_(candidate);
  const evidence = familyInboxReviewEvidenceHtml_(candidate.evidenceSummary);
  const actions = pending ? `
    <label class="field">
      <span>確認メモ（任意）</span>
      <textarea data-family-review-note maxlength="500" rows="2" placeholder="修正理由など"></textarea>
    </label>
    <div class="family-inbox-candidate-actions">
      <button type="button" class="secondary-button family-inbox-save-correction" data-family-review-action="update">修正を保存</button>
      <button type="button" data-family-review-action="approve">承認する</button>
      <button type="button" class="danger-button" data-family-review-action="reject">却下する</button>
    </div>
    <div class="family-inbox-reject-fields">
      <label class="field">
        <span>却下理由</span>
        <select data-family-review-reason>
          <option value="">選んでな</option>
          <option value="incorrect">内容が違う</option>
          <option value="duplicate">重複</option>
          <option value="not_relevant">不要な候補</option>
          <option value="unreadable">読み取れない</option>
          <option value="other">その他</option>
        </select>
      </label>
    </div>
  ` : `<p class="family-inbox-review-notice">${escapeHtml(stateLabel)}。Canonical Domainへはまだ登録してへんで。</p>`;
  return `
    <details class="family-inbox-candidate-card" data-family-review-candidate="${escapeHtml(candidate.candidateId)}" ${index === 0 ? "open" : ""}>
      <summary class="family-inbox-candidate-summary">
        <div>
          <strong>${escapeHtml(summary.label)}：${escapeHtml(summary.title)}</strong>
          <p>${escapeHtml(summary.detail)}</p>
        </div>
        <span class="family-inbox-candidate-state">${escapeHtml(stateLabel)}</span>
      </summary>
      <div class="family-inbox-candidate-body">
        <span class="family-inbox-confidence">${escapeHtml(familyInboxConfidenceLabel_(candidate.confidence))}</span>
        ${notice}
        <div class="family-inbox-candidate-fields">${familyInboxReviewFieldsHtml_(candidate)}</div>
        ${evidence}
        ${actions}
      </div>
    </details>
  `;
}

function familyInboxReviewCandidateSummary_(candidate) {
  const payload = candidate.payload || {};
  if (candidate.candidateType === "school.document") {
    return { label: "書類", title: payload.title || "学校プリント", detail: payload.documentDate ? `発行日 ${payload.documentDate}` : "発行日未記載" };
  }
  if (candidate.candidateType === "schedule.event") {
    const time = payload.startTime ? ` ${payload.startTime}` : " 時刻なし";
    return { label: "予定", title: payload.title || "予定", detail: `${payload.date || "日付未確認"}${time}` };
  }
  if (candidate.candidateType === "school.belongings") {
    return { label: "持ち物", title: Array.isArray(payload.items) ? payload.items.join("、") : "持ち物", detail: payload.date || "日付未確認" };
  }
  if (candidate.candidateType === "school.deadline") {
    const time = payload.dueTime ? ` ${payload.dueTime}` : "";
    return { label: "締切", title: payload.title || "提出物", detail: `${payload.dueDate || "日付未確認"}${time}` };
  }
  return { label: "候補", title: "確認してください", detail: "" };
}

function familyInboxReviewFieldsHtml_(candidate) {
  const payload = candidate.payload || {};
  const text = (name, label, value, max = 200) => `<label class="field"><span>${escapeHtml(label)}</span><input data-family-review-field="${escapeHtml(name)}" type="text" maxlength="${max}" value="${escapeHtml(value || "")}"></label>`;
  const date = (name, label, value) => `<label class="field"><span>${escapeHtml(label)}</span><input data-family-review-field="${escapeHtml(name)}" type="date" value="${escapeHtml(value || "")}"></label>`;
  const time = (name, label, value) => `<label class="field"><span>${escapeHtml(label)}</span><input data-family-review-field="${escapeHtml(name)}" type="time" value="${escapeHtml(value || "")}"></label>`;
  if (candidate.candidateType === "schedule.event") {
    return [text("title", "予定名", payload.title), date("date", "日付", payload.date), time("startTime", "開始時刻", payload.startTime), time("endTime", "終了時刻", payload.endTime), text("location", "場所", payload.location)].join("");
  }
  if (candidate.candidateType === "school.document") {
    const types = [["notice", "お知らせ"], ["schedule", "予定表"], ["deadline", "提出物"], ["belongings", "持ち物"], ["other", "その他"]];
    const options = types.map(([value, label]) => `<option value="${value}" ${payload.documentType === value ? "selected" : ""}>${label}</option>`).join("");
    return `${text("title", "書類名", payload.title)}${date("documentDate", "発行日", payload.documentDate)}<label class="field"><span>書類の種類</span><select data-family-review-field="documentType">${options}</select></label>`;
  }
  if (candidate.candidateType === "school.belongings") {
    return `${date("date", "日付", payload.date)}<label class="field"><span>持ち物（1行に1つ）</span><textarea data-family-review-field="items" rows="4">${escapeHtml(Array.isArray(payload.items) ? payload.items.join("\n") : "")}</textarea></label>`;
  }
  if (candidate.candidateType === "school.deadline") {
    return [text("title", "締切名", payload.title), date("dueDate", "締切日", payload.dueDate), time("dueTime", "締切時刻", payload.dueTime), text("actionRequired", "必要な対応", payload.actionRequired, 500)].join("");
  }
  return `<p class="family-inbox-review-notice">この種類は修正できません。</p>`;
}

function familyInboxReviewNoticeHtml_(candidate) {
  const notices = [];
  if (Array.isArray(candidate.warnings)) notices.push(...candidate.warnings);
  if (Array.isArray(candidate.questions)) notices.push(...candidate.questions);
  return notices.length ? `<div class="family-inbox-review-notice">${notices.slice(0, 4).map((item) => `<p>${escapeHtml(item)}</p>`).join("")}</div>` : "";
}

function familyInboxReviewEvidenceHtml_(evidenceSummary) {
  if (!Array.isArray(evidenceSummary) || !evidenceSummary.length) return "";
  return `
    <details class="family-inbox-evidence">
      <summary>元の記載を見る</summary>
      ${evidenceSummary.slice(0, 2).map((item) => `<blockquote>${escapeHtml(item.quote || "")}</blockquote>`).join("")}
    </details>
  `;
}

async function performFamilyInboxReviewAction_(action, candidate, card) {
  if (!activeFamilyInboxReview || candidate.reviewStatus !== "pending") return;
  const reviewNote = card.querySelector("[data-family-review-note]")?.value || "";
  familyInboxReviewDialog.setAttribute("aria-busy", "true");
  card.querySelectorAll("button, input, select, textarea").forEach((element) => { element.disabled = true; });
  setFamilyInboxReviewDialogStatus_("保存中…", "");
  try {
    let result;
    if (action === "update") {
      result = await updateFamilyInboxCandidate_(candidate, familyInboxReviewPayloadFromCard_(candidate, card), reviewNote);
    } else if (action === "approve") {
      result = await approveFamilyInboxCandidate_(candidate, reviewNote);
    } else if (action === "reject") {
      const reason = card.querySelector("[data-family-review-reason]")?.value || "";
      if (!reason) throw createHomeControlError("INVALID_INPUT");
      result = await rejectFamilyInboxCandidate_(candidate, reason, reviewNote);
    } else {
      throw createHomeControlError("INVALID_INPUT");
    }
    const index = activeFamilyInboxReview.candidates.findIndex((item) => item.candidateId === candidate.candidateId);
    if (index >= 0) activeFamilyInboxReview.candidates[index] = result.candidate;
    activeFamilyInboxReview.reviewStatus = result.reviewStatus;
    renderFamilyInboxReviewDetail_();
    setFamilyInboxReviewDialogStatus_(action === "update" ? "修正を保存したで。まだDomainには登録してへん。" : action === "approve" ? "承認したで。まだDomainには登録してへん。" : "却下したで。", "success");
    await loadFamilyInboxReviews_();
  } catch (error) {
    setFamilyInboxReviewDialogStatus_(familyInboxReviewErrorMessage_(error?.code), "error");
    card.querySelectorAll("button, input, select, textarea").forEach((element) => { element.disabled = false; });
  } finally {
    familyInboxReviewDialog.removeAttribute("aria-busy");
  }
}

function familyInboxReviewPayloadFromCard_(candidate, card) {
  const value = (name) => String(card.querySelector(`[data-family-review-field="${name}"]`)?.value || "").trim();
  const nullable = (name) => value(name) || null;
  if (candidate.candidateType === "schedule.event") return { title: value("title"), date: value("date"), startTime: nullable("startTime"), endTime: nullable("endTime"), location: nullable("location") };
  if (candidate.candidateType === "school.document") return { title: value("title"), documentDate: nullable("documentDate"), documentType: value("documentType") };
  if (candidate.candidateType === "school.belongings") return { date: value("date"), items: value("items").split(/\r?\n|、|,/).map((item) => item.trim()).filter(Boolean) };
  if (candidate.candidateType === "school.deadline") return { title: value("title"), dueDate: value("dueDate"), dueTime: nullable("dueTime"), actionRequired: value("actionRequired") };
  throw createHomeControlError("INVALID_INPUT");
}

function familyInboxConfidenceLabel_(confidence) {
  const value = Number(confidence);
  if (value >= 0.95) return "読み取り済み";
  if (value >= 0.8) return "要確認";
  return "読み取りに自信なし";
}

function familyInboxReviewErrorMessage_(code) {
  const normalized = String(code || "");
  if (normalized === "REVISION_CONFLICT") return "内容が更新されました。閉じて、もう一度開いて確認してな。";
  if (normalized === "NOT_FOUND") return "この確認項目は見つかりませんでした。";
  if (normalized === "FORBIDDEN") return "この端末では確認できません。";
  if (normalized === "INVALID_INPUT" || normalized === "INVALID_STATE") return "入力内容を確認してな。";
  if (normalized === "CONFIGURATION_ERROR") return "確認機能の準備がまだできていません。";
  if (normalized === "SERVICE_UNAVAILABLE") return "確認サービスへ接続できませんでした。時間をおいて再読み込みしてな。";
  if (normalized === "DATA_INTEGRITY_ERROR") return "候補のまとまりを確認できませんでした。管理者に確認してな。";
  return "確認内容を保存できませんでした。";
}

function setFamilyInboxReviewDialogStatus_(text, state) {
  familyInboxReviewDialogStatus.textContent = String(text || "");
  familyInboxReviewDialogStatus.classList.toggle("is-error", state === "error");
  familyInboxReviewDialogStatus.classList.toggle("is-success", state === "success");
}

function familyInboxReviewMemberLabel_(memberId) {
  const option = Array.from(familyInboxSubjectMember.options).find((item) => item.value === memberId);
  return option?.textContent?.trim() || "家族";
}

function familyInboxReviewDocumentLabel_(candidateTypes) {
  return Array.isArray(candidateTypes) && candidateTypes.includes("school.document") ? "学校プリント" : "家族の書類";
}

function formatFamilyInboxReviewDate_(value) {
  const date = new Date(String(value || ""));
  if (!Number.isFinite(date.getTime())) return "日時不明";
  return new Intl.DateTimeFormat("ja-JP", { timeZone: TOKYO_TIME_ZONE, month: "numeric", day: "numeric" }).format(date);
}

async function saveMemo(payload) {
  if (!GAS_WEB_APP_URL) {
    return dummyCreate(payload);
  }

  const response = await postAuthenticatedApi_(payload);

  return parseApiResponse(response);
}

async function callHomeAgent(payload) {
  if (!GAS_WEB_APP_URL) {
    return dummyHomeAgent(payload);
  }

  const response = await postAuthenticatedApi_(payload);

  return parseApiResponse(response);
}

async function callAgentChat(payload) {
  if (!GAS_WEB_APP_URL) {
    throw new Error("PALURU Mini Gateway is unavailable");
  }

  const diagnostic = createAgentChatDiagnosticContext_(payload);
  logAgentChatDiagnostic_("info", "REQUEST_START", diagnostic, {});
  let response;
  try {
    response = await postAuthenticatedApi_(payload);
  } catch (error) {
    logAgentChatDiagnostic_("error", "FETCH_FAILED", diagnostic);
    throw createAgentChatClientError("AGENT_UNAVAILABLE", "FETCH_FAILED");
  }

  const responseDetails = getAgentChatResponseDetails_(response);
  logAgentChatDiagnostic_("info", "FETCH_RESPONSE", diagnostic, responseDetails);

  if (!response.ok) {
    logAgentChatDiagnostic_("error", "API_ERROR", diagnostic, { ...responseDetails, code: "AGENT_UNAVAILABLE" });
    throw createAgentChatClientError("AGENT_UNAVAILABLE", "HTTP_NOT_OK");
  }

  let rawResponse;
  let result;
  try {
    rawResponse = await response.clone().text();
  } catch (error) {
    logAgentChatDiagnostic_("error", "API_ERROR", diagnostic, { ...responseDetails, code: "AGENT_UNAVAILABLE" });
    throw createAgentChatClientError("AGENT_UNAVAILABLE", "BODY_READ_FAILED");
  }

  const bodyDetails = getAgentChatResponseBodyDetails_(rawResponse, responseDetails.contentType);
  if (bodyDetails.isEmpty) {
    logAgentChatDiagnostic_("error", "API_ERROR", diagnostic, { ...responseDetails, code: "AGENT_UNAVAILABLE" });
    throw createAgentChatClientError("AGENT_UNAVAILABLE", "EMPTY_RESPONSE");
  }

  try {
    result = JSON.parse(rawResponse);
  } catch (error) {
    logAgentChatDiagnostic_("error", "API_ERROR", diagnostic, { ...responseDetails, code: "AGENT_UNAVAILABLE" });
    throw createAgentChatClientError("AGENT_UNAVAILABLE", "JSON_PARSE_FAILED");
  }

  if (!result || typeof result !== "object") {
    logAgentChatDiagnostic_("error", "API_ERROR", diagnostic, { ...responseDetails, code: "AGENT_ERROR" });
    throw createAgentChatClientError("AGENT_ERROR", "INVALID_RESPONSE_SHAPE");
  }

  if (!result || result.success !== true) {
    const code = String(result && result.error && result.error.code || "AGENT_ERROR");
    logAgentChatDiagnostic_("error", "API_ERROR", diagnostic, { ...responseDetails, code });
    throw createAgentChatClientError([
      "ACTOR_CONTRACT_INVALID", "TOOL_DISABLED", "CLIMATE_UNAVAILABLE", "WEATHER_UNAVAILABLE",
      "CALENDAR_UNAVAILABLE", "ROOM_NOT_FOUND", "FOLLOWUP_REQUIRED", "ACTION_NOT_ALLOWED",
      "CONFIRMATION_EXPIRED", "CONFIRMATION_ACTOR_MISMATCH", "AGENT_UNAVAILABLE", "AGENT_ERROR",
      "AGENT_BUSY", "AGENT_RATE_LIMITED", "CONFIGURATION_ERROR", "INVALID_INPUT", "TODAY_PARURU_UNAVAILABLE", "AUTOMATION_UPSTREAM_ERROR",
      "UPSTREAM_ERROR"
    ].includes(code) ? code : "AGENT_ERROR", "API_SUCCESS_FALSE");
  }
  try {
    const validated = validateAgentChatResponse(result, payload);
    logAgentChatDiagnostic_("info", "RESPONSE_OK", diagnostic, responseDetails);
    return validated;
  } catch (error) {
    const reason = error?.agentChatReason || "INVALID_RESPONSE_SHAPE";
    logAgentChatDiagnostic_("error", "API_ERROR", diagnostic, { ...responseDetails, code: "AGENT_ERROR" });
    throw createAgentChatClientError("AGENT_ERROR", reason);
  }
}

function createAgentChatDiagnosticContext_(payload) {
  return {
    action: String(payload?.action || "agentChat"),
    clientRequestIdSuffix: String(payload?.clientRequestId || "").slice(-8),
    startedAtMs: Date.now(),
  };
}

function getAgentChatResponseDetails_(response) {
  return {
    httpStatus: Number(response?.status || 0),
    contentType: String(response?.headers?.get?.("content-type") || ""),
  };
}

function getAgentChatResponseBodyDetails_(rawResponse, contentType) {
  const body = String(rawResponse || "");
  const trimmed = body.trim();
  const looksLikeHtml = /^<!doctype html|^<html[\s>]/i.test(trimmed);
  const looksLikeJson = /^[{\[]/.test(trimmed);
  return {
    contentType: String(contentType || ""),
    responseLength: body.length,
    isEmpty: trimmed.length === 0,
    reason: looksLikeHtml ? "HTML_RESPONSE" : looksLikeJson ? "JSON_RESPONSE" : "TEXT_RESPONSE",
  };
}

function logAgentChatDiagnostic_(level, reason, diagnostic, details = {}) {
  const output = {
    event: String(reason || "API_ERROR"),
    action: String(diagnostic?.action || "agentChat"),
    clientRequestIdSuffix: String(diagnostic?.clientRequestIdSuffix || ""),
    httpStatus: Number.isFinite(Number(details.httpStatus)) ? Number(details.httpStatus) : null,
    errorCode: String(details.code || "").replace(/[^A-Z0-9_]/g, "").slice(0, 80) || null,
    elapsedMs: Math.max(0, Date.now() - Number(diagnostic?.startedAtMs || Date.now())),
    buildId: typeof BUILD_ID === "string" ? BUILD_ID : "",
  };
  const logger = level === "error" ? console.error : console.info;
  logger("[PALURU agentChat]", output);
}

function sanitizeAgentPerformanceDiagnostic_(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : null;
  if (!source) return null;
  const keys = ["routerMs", "serviceMs", "totalMs", "openAiCallCount", "serviceCallCount"];
  const result = {};
  for (const key of keys) {
    const numeric = Number(source[key]);
    if (!Number.isFinite(numeric) || numeric < 0) return null;
    result[key] = numeric;
  }
  return result;
}

function createAgentChatClientError(code, agentChatReason = "") {
  const error = new Error("Agent Gateway request failed");
  error.code = code;
  error.agentChatReason = agentChatReason;
  return error;
}

async function executeHomeAgentAction(candidate) {
  if (!canUseHomeControl_()) throw createHomeControlError("HOME_CONTROL_FORBIDDEN");
  if (!GAS_WEB_APP_URL) {
    return {
      success: true,
      result: {
        activePause: candidate?.skill === "pauseRoomAutomation"
          ? { expiresAt: candidate?.parameters?.expiresAt || "" }
          : null,
      },
      message: "dummy home agent action",
    };
  }

  const response = await postAuthenticatedApi_({
      action: "homeAgentAction",
      confirmationId: String(candidate?.confirmationId || ""),
      clientRequestId: String(candidate?.clientRequestId || ""),
  });

  return parseApiResponse(response);
}

async function executeAgentActionConfirmation(candidate) {
  if (!canUseHomeControl_()) throw createHomeControlError("HOME_CONTROL_FORBIDDEN");
  if (!GAS_WEB_APP_URL) {
    return {
      success: true,
      operation: candidate?.command === "automation.resume" ? "resume" : "pause",
      result: {
        activePause: candidate?.command === "automation.pause" ? { expiresAt: "" } : null,
      },
    };
  }

  const response = await postAuthenticatedApi_({
      action: "agentActionConfirm",
      confirmationId: String(candidate?.confirmationId || ""),
      clientRequestId: String(candidate?.clientRequestId || ""),
  });

  return parseApiResponse(response);
}

async function cancelAgentActionConfirmation(candidate) {
  if (!canUseHomeControl_()) throw createHomeControlError("HOME_CONTROL_FORBIDDEN");
  if (!GAS_WEB_APP_URL) {
    return { success: true, status: "cancelled" };
  }
  const response = await postAuthenticatedApi_({
      action: "agentActionCancel",
      confirmationId: String(candidate?.confirmationId || ""),
      clientRequestId: String(candidate?.clientRequestId || ""),
  });
  return parseApiResponse(response);
}

async function callHomeControlApi(payload, options = {}) {
  if (!GAS_WEB_APP_URL) throw createHomeControlError("HOME_CONTROL_UNAVAILABLE");
  let response;
  try {
    response = await postAuthenticatedApi_(payload, options);
  } catch (cause) {
    throw createHomeControlError("HOME_CONTROL_UNAVAILABLE", {
      cause,
      transportClassification: String(cause?.name || "") === "AbortError" ? "timeout" : "network",
    });
  }
  const featureCall = /^(?:health\.|pet\.health\.|familyInbox\.|familyHealth\.|familyWorks\.|nurseOkanComment$|(?:list|get)HandballMatchVideo)/.test(String(payload?.action || ""));
  if (!response.ok) {
    const errorResponse = await readHomeControlErrorResponse_(response);
    const forbidden = featureCall && errorResponse?.error?.code === "FORBIDDEN";
    if (forbidden) void refreshMembershipFeatures_?.("forbidden");
    throw createHomeControlError(forbidden ? "FORBIDDEN" : "HOME_CONTROL_UNAVAILABLE", {
      httpStatus: response.status,
      response: errorResponse,
      transportClassification: "http",
    });
  }
  let result;
  try {
    result = await response.json();
  } catch (error) {
    throw createHomeControlError("HOME_CONTROL_UNAVAILABLE", {
      httpStatus: response.status,
      cause: error,
      transportClassification: "parse",
    });
  }
  if (!result || result.success !== true) {
    if (featureCall && result?.error?.code === "FORBIDDEN") {
      void refreshMembershipFeatures_?.("forbidden");
    }
    throw createHomeControlError(String(result?.error?.code || "HOME_CONTROL_FAILED"), {
      httpStatus: response.status,
      response: result,
      message: result?.message,
      transportClassification: "business",
    });
  }
  return result.data || {};
}

async function postAuthenticatedApi_(payload, options = {}) {
  if (!firebaseAuthService || appAuthenticationState !== "active_member") {
    throw createHomeControlError("AUTHENTICATION_REQUIRED");
  }
  const source = payload && typeof payload === "object" ? payload : {};
  const request = Object.assign({}, source);
  ["auth", "deviceId", "pairingToken", "memberUserId", "userId", "userDisplayName", "calendarSuffix", "role", "capabilities", "homeId", "_authenticatedActor"].forEach((key) => delete request[key]);
  request.auth = await firebaseAuthService.getAuthEnvelope(false);
  if (options.signal?.aborted) throw Object.assign(new Error("REQUEST_ABORTED"), {name:"AbortError"});
  // Optional metadata-only instrumentation; never pass credentials to the hook.
  try { if (typeof options.onRequestStart === "function") options.onRequestStart(); } catch (_) {}
  return fetch(GAS_WEB_APP_URL, {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(request),
    signal: options.signal,
  });
}

async function saveHomePins_(payload, signal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 15000);
  try {
    const response = await postAuthenticatedApi_({ action: "home.pins.save", ...payload }, { signal: controller.signal });
    if (!response.ok) throw new Error("PINS_SAVE_FAILED");
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

async function callHomeControlReadOnlyApi_(payload) {
  const diagnostics = transportDiagnostics_();
  const requestId = String(payload?.request_id || diagnostics?.requestId() || "");
  const requestPayload = requestId ? { ...payload, request_id: requestId } : payload;
  const diagnostic = diagnostics?.start("kaz_read", requestPayload?.action, requestId);
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const startedAt = Date.now();
    const timer = setTimeout(() => controller.abort(), KAZ_OS_READ_TIMEOUT_MS);
    try {
      const result = await callHomeControlApi({ ...requestPayload, transport_attempt: attempt + 1 }, { signal: controller.signal });
      logKazOsReadDiagnostic_(diagnostic, requestPayload?.action, attempt, Date.now() - startedAt, null, "success");
      return result;
    } catch (error) {
      lastError = error;
      const retryable = attempt === 0 && isKazOsReadRetryable_(error);
      logKazOsReadDiagnostic_(diagnostic, requestPayload?.action, attempt, Date.now() - startedAt, error, retryable ? "retry" : "unresolved");
      if (attempt > 0 || !isKazOsReadRetryable_(error)) throw error;
      await new Promise(resolve => setTimeout(resolve, KAZ_OS_READ_RETRY_DELAY_MS));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || createHomeControlError("HOME_CONTROL_UNAVAILABLE");
}

function isKazOsReadRetryable_(error) {
  if (!error || error.code !== "HOME_CONTROL_UNAVAILABLE") return false;
  if (Number.isFinite(error.httpStatus)) return error.httpStatus >= 500 || error.httpStatus === 200;
  const name = String(error.cause?.name || "");
  return name === "AbortError" || error.cause instanceof TypeError;
}

function logKazOsReadDiagnostic_(diagnostic, action, attempt, elapsedMs, error, outcome) {
  try {
    const diagnostics = transportDiagnostics_();
    const serverDiagnostic = action === "kazOs.inbox.get" ? safeKazOsInboxFailureDiagnostic_(error?.response?.diagnostics) : null;
    const classification = serverDiagnostic?.gatewayHttpStatus != null && serverDiagnostic.gatewayHttpStatus !== 200
      ? "http" : error ? diagnostics?.classifyError(error) : "none";
    if (diagnostics && diagnostic) {
      diagnostics.record(diagnostic, {
        attempt: Number(attempt) + 1,
        elapsedMs: serverDiagnostic?.elapsedMs ?? elapsedMs,
        classification,
        httpStatus: serverDiagnostic?.gatewayHttpStatus ?? (Number.isFinite(error?.httpStatus) ? error.httpStatus : null),
        backendStage: serverDiagnostic?.failedStage || (error?.transportClassification === "timeout" ? "CLIENT_TIMEOUT" : error ? "MINI_RESPONSE" : "MINI_COMPLETE"),
        transportType: "GAS",
        outcome,
        errorCode: serverDiagnostic?.errorCode || error?.code || null,
      });
      return;
    }
    if (typeof console === "undefined" || typeof console.info !== "function") return;
    console.info("[PALURU Kaz OS Read]", {
      action: String(action || "").slice(0, 80),
      attempt: Number(attempt) + 1,
      elapsedMs: Math.max(0, Number(elapsedMs) || 0),
      errorCode: error ? String(error.code || "UNKNOWN").slice(0, 80) : null,
      httpStatus: Number.isFinite(error?.httpStatus) ? error.httpStatus : null,
      buildId: typeof globalThis.BUILD_ID === "string" ? globalThis.BUILD_ID : "",
      outcome: String(outcome || "unresolved"),
    });
  } catch (_) {
    // Diagnostics must never affect read results.
  }
}

function safeKazOsInboxFailureDiagnostic_(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const stages = new Set(["AUTH_RESOLVE", "CALENDAR_CAPTURE", "GATEWAY_CONFIG", "GATEWAY_POST", "GATEWAY_HTTP_RESPONSE",
    "GATEWAY_RESPONSE_PARSE", "CANDIDATE_MERGE", "DTO_SANITIZE", "DECISION_LEDGER"]);
  const codes = new Set(["FORBIDDEN", "UNAUTHORIZED_DEVICE", "MEMBERSHIP_NOT_FOUND", "KAZ_NOT_CONNECTED",
    "KAZ_READ_ONLY", "KAZ_REQUEST_ID_INVALID", "KAZ_SOURCE_FAILED"]);
  const gatewayHttpStatus = Number(value.gateway_http_status);
  const elapsedMs = Number(value.elapsed_ms);
  const errorCode = String(value.error_code || "");
  const failedStage = String(value.failed_stage || "");
  return {
    gatewayHttpStatus: Number.isInteger(gatewayHttpStatus) && gatewayHttpStatus >= 100 && gatewayHttpStatus <= 599 ? gatewayHttpStatus : null,
    errorCode: codes.has(errorCode) ? errorCode : null,
    failedStage: stages.has(failedStage) ? failedStage : null,
    elapsedMs: Number.isInteger(elapsedMs) && elapsedMs >= 0 && elapsedMs <= 600000 ? elapsedMs : null,
  };
}

async function readHomeControlErrorResponse_(response) {
  try { return await response.clone().json(); } catch (_) { return null; }
}

function createHomeControlError(code, details = {}) {
  const error = new Error(String(details.message || "Home control request failed"));
  error.code = String(code || "HOME_CONTROL_FAILED");
  if (Number.isFinite(Number(details.httpStatus))) error.httpStatus = Number(details.httpStatus);
  if (Object.prototype.hasOwnProperty.call(details, "response")) error.response = details.response;
  if (details.cause) error.cause = details.cause;
  if (details.transportClassification) error.transportClassification = String(details.transportClassification);
  return error;
}

function buildHomeAgentPayload(messageText, options = {}) {
  return {
    action: "homeAgent",
    message: messageText,
    clientRequestId: options.clientRequestId || createUuid(),
    conversationId: "",
    context: homeAgentConversationContext,
  };
}

async function submitHomeAgentQuery(messageText, options = {}) {
  const payload = buildHomeAgentPayload(messageText, options);
  pendingHomeAgentRetry = { type: "homeAgent", message: messageText, clientRequestId: payload.clientRequestId };
  clearAgentFormMessage();
  setSending(true, PARURU_MESSAGES.action.homeAgentLoading, "ask");
  setParuruSpeech("idle", "ちょっと家の中、見てくる。");
  renderHomeAgentLoading();

  try {
    const response = await callHomeAgent(payload);
    const result = normalizeHomeAgentResult(response);
    if (result.conversationContext) {
      homeAgentConversationContext = result.conversationContext;
    }
    memoInput.value = "";
    pendingHomeAgentRetry = null;
    clearAgentFormMessage();
    renderHomeAgentResult(result);
    setParuruSpeech("idle", getHomeAgentSpeech(result));
    resetParuruSpeechSoon();
    revealPanelIfNeeded(homeAgentCard);
  } catch (error) {
    renderHomeAgentError({ retryable: true });
    setParuruState("error");
    revealPanelIfNeeded(homeAgentCard);
  } finally {
    setSending(false);
  }
}

function buildAgentChatPayload(messageText, options = {}) {
  const sessionId = options.sessionId || getOrCreateAgentChatSessionId();
  const clientRequestId = options.clientRequestId || createUuid();
  return {
    action: "agentChat",
    message: String(messageText || "").trim(),
    sessionId,
    clientRequestId,
    requestMetadata: buildAgentRequestMetadata(messageText, {
      purpose: options.purpose,
      sessionId,
      clientRequestId,
      memoAttributes: options.memoAttributes,
    }),
  };
}

function buildAgentRequestMetadata(messageText, options = {}) {
  const text = String(messageText || "").trim();
  const profile = getCurrentProfile();
  const roomHint = resolveAgentRoomHint(text);
  const familyScope = /家族|みんな|全員/.test(text);
  return {
    sessionId: String(options.sessionId || ""),
    clientRequestId: String(options.clientRequestId || ""),
    purpose: String(options.purpose || "home-state").slice(0, 80),
    intent: classifyHomeInputIntent(text),
    roomHint,
    calendarScopeHint: familyScope ? "family" : "mine",
    todayParuruSettings: {
      selectedMemberKeys: resolveCalendarMemberKeysForServer(profile.selectedCalendarMemberKeys),
      includeUnknown: profile.includeUnknownCalendarEvents === true,
      tomorrowScheduleStartTime: getTomorrowScheduleStartTime(profile),
      scope: familyScope ? "family" : "mine",
    },
    memoAttributes: normalizeAgentMemoAttributes(options.memoAttributes),
  };
}

function resolveAgentRoomHint(text) {
  const value = String(text || "");
  if (/リビング|居間/.test(value)) return "living";
  if (/寝室/.test(value)) return "bedroom";
  if (/子ども部屋|子供部屋|キッズ/.test(value)) return "kids_room";
  if (/書斎|仕事部屋/.test(value)) return "study";
  return null;
}

function normalizeAgentMemoAttributes(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    visibility: String(source.visibility || "").slice(0, 40),
    category: String(source.category || "").slice(0, 80),
    priority: String(source.priority || "").slice(0, 40),
  };
}

async function submitAgentChatQuery(messageText, options = {}) {
  const request = options.request || {
    type: "agentChat",
    purpose: options.purpose || "home-state",
    ...buildAgentChatPayload(messageText, options),
  };
  const payload = {
    action: request.action,
    message: request.message,
    sessionId: request.sessionId,
    clientRequestId: request.clientRequestId,
    requestMetadata: request.requestMetadata,
  };
  pendingHomeAgentRetry = request;
  const loadingMessage = request.purpose === "calendar"
    ? "ぱるるが予定を確認中…"
    : request.purpose === "today-paruru"
      ? "ぱるるが予定を確認中…（今日の予定とタスク）"
    : request.purpose === "home-read"
      ? (isAirconReadQuery(request.message)
        ? "ぱるるがエアコンの状態を確認中…"
        : "ぱるるが家の状態を確認中…")
    : request.purpose === "automation-action"
      ? "ぱるるが操作内容を確認中…"
      : request.purpose === "aircon-action"
        ? "ぱるるが操作内容を確認中…"
      : "ぱるるが確認中…";
  clearAgentFormMessage();
  setSending(true, loadingMessage, "ask");
  setParuruSpeech("idle", loadingMessage);
  renderHomeAgentLoading(loadingMessage);
  const requestStartedAt = new Date().toISOString();

  try {
    const result = await callAgentChat(payload);
    if (!result.actionConfirmation) {
      memoInput.value = "";
    }
    pendingHomeAgentRetry = null;
    clearAgentFormMessage();
    renderAgentChatReply(result.reply);
    if (result.actionConfirmation) {
      if (canUseHomeControl_()) {
        renderHomeAgentActionConfirmation({
          type: "agentActionConfirmation",
          confirmationId: result.actionConfirmation.confirmationId,
          clientRequestId: result.clientRequestId,
          command: result.actionConfirmation.command,
          roomLabel: result.actionConfirmation.roomLabel,
          actionLabel: result.actionConfirmation.command === "automation.pause" ? "実行する" : "実行する",
          confirmationMessage: result.actionConfirmation.summary,
        });
      } else {
        renderHomeAgentControlUnavailableNotice();
      }
    }
    if (result.followup) {
      try {
        renderFollowupPanel("home", {
          id: result.followup.itemId,
          needsFollowup: true,
          followupQuestion: result.followup.question,
          followupInputType: result.followup.inputType,
          followupOrigin: "agentChat",
        });
      } catch (error) {
        error.agentChatReason = "FOLLOWUP_FAILED";
        throw error;
      }
    } else if (request.purpose === "memo") {
      hideFollowupPanel("home");
    }
    setParuruSpeech("homeAgent");
    resetParuruSpeechSoon();
    revealPanelIfNeeded(homeAgentCard);
  } catch (error) {
    const retryable = error && error.code === "AGENT_UNAVAILABLE";
    logAgentChatDiagnostic_("error", "API_ERROR", {
      action: String(request.action || "agentChat"),
      clientRequestId: String(request.clientRequestId || ""),
      startedAtMs: Date.parse(requestStartedAt),
    }, {
      code: String(error?.code || "AGENT_ERROR"),
    });
    const errorMessage = getAgentChatUserMessage(error?.code, retryable);
    renderHomeAgentError({ retryable, message: errorMessage });
    setParuruState("error");
    revealPanelIfNeeded(homeAgentCard);
  } finally {
    setSending(false);
  }
}

function getAgentChatUserMessage(code, retryable = false) {
  if (retryable || code === "AGENT_UNAVAILABLE") {
    return "一時的に確認先へつながらんかった。少し待ってからもう一回試して。";
  }
  const messages = {
    ACTOR_CONTRACT_INVALID: "この端末の利用情報を確認できんかった。端末の登録状態を確認してな。",
    TOOL_DISABLED: "この相談機能は今は使えんようにしとる。",
    CLIMATE_UNAVAILABLE: "室温・湿度を今は取得できんかった。",
    WEATHER_UNAVAILABLE: "外の天気を今は取得できんかった。",
    CALENDAR_UNAVAILABLE: "予定を今は取得できんかった。",
    TODAY_PARURU_UNAVAILABLE: "今日の予定とタスクを今はまとめて確認できんかった。",
    ROOM_NOT_FOUND: "指定された部屋を見つけられんかった。",
    FOLLOWUP_REQUIRED: "確認に必要な情報が足りんかった。部屋や日時を教えてな。",
    ACTION_NOT_ALLOWED: "この端末ではその操作はできん。",
    AUTOMATION_UPSTREAM_ERROR: "家電・自動制御の確認先につながらんかった。実行はしてないで。",
    UPSTREAM_ERROR: "確認先のサービスにつながらんかった。実行や保存はしてないで。",
    CONFIRMATION_EXPIRED: "確認の期限が切れとる。もう一度相談してな。",
    CONFIRMATION_ACTOR_MISMATCH: "確認を作った端末と違うため実行できん。",
    AGENT_BUSY: "利用が集中しとる。少し待ってからもう一回試してな。",
    AGENT_RATE_LIMITED: "少し待ってからもう一回試してな。",
    INVALID_INPUT: "入力内容を確認してな。",
  };
  return messages[code] || "今はこの確認を完了できんかった。繰り返しても直らん場合は設定を確認してな。";
}

function validateAgentChatResponse(response, request) {
  const reply = String(response && response.reply || "").trim();
  if (
    !response ||
    response.success !== true ||
    !reply ||
    response.sessionId !== request.sessionId ||
    response.clientRequestId !== request.clientRequestId
  ) {
    const error = new Error("Invalid Agent Gateway response");
    error.agentChatReason = "INVALID_RESPONSE_SHAPE";
    throw error;
  }
  const result = { reply, sessionId: request.sessionId, clientRequestId: request.clientRequestId };
  if (Object.prototype.hasOwnProperty.call(response, "followup")) {
    try {
      result.followup = validateAgentFollowup(response.followup);
    } catch (error) {
      error.agentChatReason = "FOLLOWUP_FAILED";
      throw error;
    }
  }
  if (Object.prototype.hasOwnProperty.call(response, "actionConfirmation")) {
    result.actionConfirmation = validateAgentActionConfirmation(response.actionConfirmation);
  }
  return result;
}

function validateAgentActionConfirmation(confirmation) {
  const confirmationId = String(confirmation?.confirmationId || "").trim();
  const command = String(confirmation?.command || "").trim();
  const roomLabel = String(confirmation?.roomLabel || "").trim();
  const summary = String(confirmation?.summary || "").trim();
  const expiresAt = String(confirmation?.expiresAt || "").trim();
  const allowedCommands = new Set(["automation.pause", "automation.resume", "aircon.power", "aircon.applySettings"]);
  if (confirmation?.required !== true || !isUuid(confirmationId) || !allowedCommands.has(command)
      || !roomLabel || Array.from(roomLabel).length > 40
      || !summary || Array.from(summary).length > 200
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(expiresAt)) {
    throw new Error("Invalid Agent action confirmation");
  }
  return { required: true, confirmationId, command, roomLabel, summary, expiresAt };
}

function validateAgentFollowup(followup) {
  const itemId = String(followup?.itemId || "").trim();
  const question = String(followup?.question || "").trim();
  const inputType = String(followup?.inputType || "").trim();
  const allowedTypes = new Set(["date", "datetime", "time", "text", "yesno"]);
  if (followup?.required !== true || !isUuid(itemId) || !question
      || Array.from(question).length > 300 || !allowedTypes.has(inputType)) {
    throw new Error("Invalid Agent Gateway followup");
  }
  return { required: true, itemId, question, inputType };
}

function buildMemoCredentialPayload(action) {
  return action ? { action } : {};
}

function buildCreateWithAIPayload(memo) {
  const selectedPriority = getSelectedPriority();
  const profile = getCurrentProfile();
  const payload = {
    action: "createWithAI",
    memo,
    visibility: "private",
    ...buildMemoCredentialPayload(),
  };

  if (categoryExplicitlySelected && categoryInput.value) {
    payload.category = categoryInput.value;
  }

  if (priorityExplicitlySelected || selectedPriority !== DEFAULT_PRIORITY) {
    payload.priority = selectedPriority;
  }

  debugLog("[Paruru] createWithAI payload", {
    action: payload.action,
    hasMemo: Boolean(payload.memo),
    category: payload.category || "",
    priority: payload.priority || "",
  });
  return payload;
}

async function fetchInboxItems() {
  if (!GAS_WEB_APP_URL) {
    return sortInboxItemsNewestFirst(loadDummyItems().filter(isInboxItem));
  }

  const response = await postAuthenticatedApi_(buildMemoCredentialPayload("list"));
  const result = await parseApiResponse(response);
  return sortInboxItemsNewestFirst((result.data || []).filter(isInboxItem));
}

async function loadNotificationCandidates(options = {}) {
  if (!hasMembershipCapability_("home.read")) return [];
  const now = Date.now();
  if (notificationCandidatesState.inFlight) {
    return notificationCandidatesState.inFlight;
  }

  if (!options.force && now - notificationCandidatesState.lastFetchedAt < NOTIFICATION_CACHE_MS) {
    const healthTask = await fetchNextHealthTask_();
    const displayItems = prependVirtualHealthTask_(notificationCandidatesState.items, healthTask);
    renderNotificationCandidates(
      displayItems,
      notificationCandidatesState.totalCount + (healthTask ? 1 : 0),
      notificationCandidatesState.includeTomorrow,
      notificationCandidatesState.warnings
    );
    renderNotificationWarnings(notificationCandidatesState.warnings);
    scheduleNotificationBoundary(notificationCandidatesState.items);
    return notificationCandidatesState.items;
  }

  const hasPreviousItems = notificationCandidatesState.items.length > 0;
  if (!hasPreviousItems) renderNotificationLoading();
  notificationCandidatesState.inFlight = fetchNotificationCandidates()
    .then((result) => {
      const items = result.items || [];
      notificationCandidatesState = {
        lastFetchedAt: Date.now(),
        inFlight: null,
        items,
        totalCount: result.count || items.length,
        includeTomorrow: Boolean(result.includeTomorrow),
        warnings: Array.isArray(result.warnings) ? result.warnings : [],
      };
      return fetchNextHealthTask_().then((healthTask) => {
        const displayItems = prependVirtualHealthTask_(items, healthTask);
        renderNotificationCandidates(
          displayItems,
          notificationCandidatesState.totalCount + (healthTask ? 1 : 0),
          notificationCandidatesState.includeTomorrow,
          notificationCandidatesState.warnings
        );
        renderNotificationWarnings(notificationCandidatesState.warnings);
        scheduleNotificationBoundary(items);
        return items;
      });
    })
    .catch((error) => {
      debugLog("[Paruru] notification candidates failed", error?.message || error);
      notificationCandidatesState.inFlight = null;
      if (options.throwOnError) {
        renderNotificationError();
        throw error;
      }
      if (notificationCandidatesState.items.length > 0) {
        notificationCandidatesState.warnings = ["notification_refresh_failed"];
        const displayItems = prependVirtualHealthTask_(notificationCandidatesState.items, healthTaskCache);
        renderNotificationCandidates(
          displayItems,
          notificationCandidatesState.totalCount + (healthTaskCache ? 1 : 0),
          notificationCandidatesState.includeTomorrow,
          notificationCandidatesState.warnings
        );
        renderNotificationWarnings(notificationCandidatesState.warnings);
        scheduleNotificationBoundary(notificationCandidatesState.items);
        return notificationCandidatesState.items;
      }
      renderNotificationError();
      return [];
    });

  return notificationCandidatesState.inFlight;
}

if (typeof document.addEventListener === "function") {
  document.addEventListener("nurse-okan:daily-saved", () => {
    healthTaskCache = null;
    notificationCandidatesState.lastFetchedAt = 0;
    if (activeView === "home") {
      void loadNotificationCandidates({ force: true });
    }
  });
}

async function fetchNotificationCandidates() {
  const profile = getCurrentProfile();
  if (!GAS_WEB_APP_URL) {
    const plan = getRollingCalendarRequestPlan(Date.now(), getTomorrowScheduleStartTime(profile));
    return buildRollingNotificationResult(
      await dummyNotificationCandidates(profile.userId),
      null,
      plan,
      Date.now()
    );
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), NOTIFICATION_READ_TIMEOUT_MS);
  try {
    const response = await postAuthenticatedApi_({
      ...buildMemoCredentialPayload("todayParuruContext"),
      selectedMemberKeys: resolveCalendarMemberKeysForServer(profile.selectedCalendarMemberKeys).join(","),
      includeUnknown: profile.includeUnknownCalendarEvents ? "true" : "false",
      tomorrowScheduleStartTime: getTomorrowScheduleStartTime(profile),
    }, { signal: controller.signal });
    return await parseApiResponse(response);
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchNotificationCandidatesForDate(profile, targetDate) {
  const response = await postAuthenticatedApi_({
      ...buildMemoCredentialPayload("notificationCandidates"),
      limit: "50",
      date: targetDate,
      selectedMemberKeys: resolveCalendarMemberKeysForServer(profile.selectedCalendarMemberKeys).join(","),
      includeUnknown: profile.includeUnknownCalendarEvents ? "true" : "false",
  });
  return parseApiResponse(response);
}

function buildRollingNotificationResult(todayResult, tomorrowResult, plan, nowMs) {
  const todayItems = Array.isArray(todayResult?.items) ? todayResult.items : [];
  const nonCalendarItems = todayItems.filter((item) => !isGoogleCalendarCandidate(item));
  const todayCalendarItems = sortRollingCalendarItems(todayItems
    .filter(isGoogleCalendarCandidate)
    .map((item) => ({ ...item, rollingDisplayDate: plan.today, rollingDay: "today" }))
    .filter((item) => isRollingCalendarCandidateVisible(item, plan.today, nowMs)));
  const tomorrowCalendarItemsRaw = plan.includeTomorrow && Array.isArray(tomorrowResult?.items)
    ? sortRollingCalendarItems(tomorrowResult.items
      .filter(isGoogleCalendarCandidate)
      .map((item) => ({ ...item, rollingDisplayDate: plan.tomorrow, rollingDay: "tomorrow" }))
      .filter((item) => isRollingCalendarCandidateVisible(item, plan.tomorrow, nowMs)))
    : [];
  const todayCalendarKeys = new Set(todayCalendarItems.map(buildCalendarOccurrenceKey));
  const tomorrowCalendarItems = tomorrowCalendarItemsRaw.filter((item) => {
    const key = buildCalendarOccurrenceKey(item);
    return !key || !todayCalendarKeys.has(key);
  });
  const items = [...nonCalendarItems, ...todayCalendarItems, ...tomorrowCalendarItems];
  const warnings = [
    ...(Array.isArray(todayResult?.warnings) ? todayResult.warnings : []),
    ...(Array.isArray(tomorrowResult?.warnings) ? tomorrowResult.warnings : []),
  ];
  if ([...todayCalendarItems, ...tomorrowCalendarItems].some((item) => item.rollingWarning === "calendar_end_missing")) {
    warnings.push("calendar_end_missing");
  }
  return {
    success: true,
    items,
    count: items.length,
    includeTomorrow: plan.includeTomorrow,
    warnings: [...new Set(warnings)],
  };
}

function isGoogleCalendarCandidate(item) {
  return String(item?.sourceType || "") === "google_calendar";
}

function buildCalendarOccurrenceKey(item) {
  if (!isGoogleCalendarCandidate(item)) return "";
  const stableId = String(item.sourceId || item.id || "").trim();
  const start = String(item.startAt || buildRollingDateTime(item.eventStart, item.eventStartTime) || "").trim();
  const end = String(item.endAt || buildRollingDateTime(item.eventEnd, item.eventEndTime) || item.eventEnd || "").trim();
  if (stableId && start) return `id:${stableId}|start:${start}|end:${end}`;
  const title = String(item.rawTitle || item.cleanTitle || item.title || "").trim();
  const member = String(item.memberKey || "").trim();
  if (!start || !end || !title) return "";
  return `fallback:${start}|${end}|${title}|${member}|${Boolean(item.allDay)}`;
}

function isRollingCalendarCandidateVisible(item, displayDate, nowMs) {
  if (!isGoogleCalendarCandidate(item)) return true;
  if (item.allDay === true) {
    const exclusiveEndDate = normalizeRollingDate(item.eventEnd || item.endAt);
    if (!exclusiveEndDate) {
      item.rollingWarning = "calendar_end_missing";
      return true;
    }
    return displayDate < exclusiveEndDate;
  }
  const endMs = parseTokyoCandidateDateTime(item.endAt || buildRollingDateTime(item.eventEnd, item.eventEndTime));
  if (endMs === null) {
    item.rollingWarning = "calendar_end_missing";
    return true;
  }
  return endMs > nowMs;
}

function sortRollingCalendarItems(items) {
  return [...items].sort((left, right) => {
    if (Boolean(left.allDay) !== Boolean(right.allDay)) return left.allDay ? -1 : 1;
    const leftStart = parseTokyoCandidateDateTime(left.startAt || buildRollingDateTime(left.eventStart, left.eventStartTime));
    const rightStart = parseTokyoCandidateDateTime(right.startAt || buildRollingDateTime(right.eventStart, right.eventStartTime));
    if (leftStart === null && rightStart === null) return 0;
    if (leftStart === null) return 1;
    if (rightStart === null) return -1;
    return leftStart - rightStart;
  });
}

async function updateInboxItem(id, updates) {
  if (!GAS_WEB_APP_URL) {
    return dummyUpdate(id, updates);
  }

  try {
    const response = await postAuthenticatedApi_({ ...buildMemoCredentialPayload("update"), id, ...updates });

    return await parseApiResponse(response);
  } catch (error) {
    logInboxUpdateFailure_(id, error);
    throw error;
  }
}

async function answerFollowup(payload) {
  if (!GAS_WEB_APP_URL) {
    return dummyAnswerFollowup(payload);
  }

  const response = await postAuthenticatedApi_({ ...buildMemoCredentialPayload("answerFollowup"), ...payload });

  return parseApiResponse(response);
}

async function syncCalendar(payload) {
  if (!GAS_WEB_APP_URL) {
    return dummySyncCalendar(payload);
  }

  debugLog("[Paruru] syncCalendar payload", sanitizeCalendarPayloadForLog(payload));
  const response = await postAuthenticatedApi_({ ...buildMemoCredentialPayload("syncCalendar"), ...payload });

  return parseApiResponse(response, { debugLabel: "syncCalendar" });
}

async function updateCalendar(payload) {
  if (!GAS_WEB_APP_URL) {
    return dummyUpdateCalendar(payload);
  }

  const response = await postAuthenticatedApi_({ ...buildMemoCredentialPayload("updateCalendar"), ...payload });

  return parseApiResponse(response);
}

async function deleteInboxItem(id) {
  if (!GAS_WEB_APP_URL) {
    return dummyDelete(id);
  }

  const response = await postAuthenticatedApi_({ ...buildMemoCredentialPayload("delete"), id });

  return parseApiResponse(response);
}

async function parseApiResponse(response, options = {}) {
  const debugLabel = options.debugLabel || "";
  if (debugLabel) {
    debugLog(`[Paruru] ${debugLabel} HTTP status`, response.status);
  }

  if (!response.ok) {
    const error = new Error(`Request failed: ${response.status}`);
    error.httpStatus = response.status;
    error.responseSuccess = null;
    throw error;
  }

  let result;
  try {
    result = await response.json();
  } catch (cause) {
    const error = new Error("Invalid API response");
    error.httpStatus = response.status;
    error.responseSuccess = null;
    throw error;
  }
  if (debugLabel) {
    debugLog(`[Paruru] ${debugLabel} parsed response`, sanitizeApiResponseForLog(result));
  }

  if (!result.success) {
    const error = new Error(result.message || "API failed");
    error.httpStatus = response.status;
    error.responseSuccess = false;
    error.responseErrorCode = String(result?.error?.code || "").trim();
    error.responseMessage = String(result?.message || "").trim();
    if (error.responseErrorCode) error.code = error.responseErrorCode;
    throw error;
  }

  return result;
}

function logInboxUpdateFailure_(id, error) {
  console.error("[Paruru] Inbox update failed", {
    action: "update",
    httpStatus: Number.isFinite(Number(error?.httpStatus)) ? Number(error.httpStatus) : null,
    responseSuccess: typeof error?.responseSuccess === "boolean" ? error.responseSuccess : null,
    responseErrorCode: String(error?.responseErrorCode || error?.code || "").trim(),
    responseMessage: String(error?.responseMessage || error?.message || "").trim(),
    inboxId: String(id || "").trim(),
    role: String(activeMembershipContext?.role || "").trim(),
    authenticated: typeof appAuthenticationState !== "undefined" && appAuthenticationState === "active_member",
  });
}

function buildInboxUpdateFailureMessage_(error) {
  const code = String(error?.responseErrorCode || error?.code || "").trim();
  return `完了できませんでした${code ? `（${code}）` : ""}`;
}

function renderInboxLoading() {
  inboxList.innerHTML = `<div class="empty-state">読み込み中...</div>`;
}

function renderInboxError() {
  inboxList.innerHTML = `
    <div class="empty-state inbox-error-state">
      <p>Inboxを読み込めませんでした。</p>
      <button type="button" class="secondary-button" data-inbox-retry>再試行</button>
    </div>
  `;
}

function renderNotificationLoading() {
  setNotificationViewState("loading");
  todayParuru.dataset.calendarState = "loading";
  todayParuru.classList.remove("is-hidden");
  todayParuruLine.textContent = formatParuruLine_(PARURU_MESSAGES.notification.loadingLine);
  todayParuruLine.classList.remove("is-hidden");
  todayParuruList.innerHTML = `<p class="today-paruru-empty">${escapeHtml(formatParuruLine_(PARURU_MESSAGES.notification.loadingBody))}</p>`;
  todayParuruAllButton.classList.add("is-hidden");
}

function renderNotificationError() {
  setNotificationViewState("error");
  todayParuru.dataset.calendarState = "unavailable";
  setParuruSpeech("error");
  todayParuru.classList.remove("is-hidden");
  todayParuruLine.classList.add("is-hidden");
  todayParuruLine.textContent = "";
  todayParuruList.innerHTML = `
    <div class="today-paruru-error">
      <p>${escapeHtml(formatParuruLine_(PARURU_MESSAGES.notification.error))}</p>
      <button class="secondary-button" type="button" data-notification-refresh>もう一回</button>
    </div>
  `;
  todayParuruAllButton.classList.add("is-hidden");
}

function renderNotificationWarnings(warnings) {
  const values = Array.isArray(warnings) ? warnings : [];
  let text = "";
  if (values.includes("tomorrow_notifications_unavailable")) {
    text = "明日の予定だけ取得できんかった。今日の分は表示しとるで。";
  } else if (values.includes("calendar_events_unavailable")) {
    text = "Google Calendarの予定を取得できませんでした。予定なしとは確認できていません。";
  } else if (values.includes("notification_refresh_failed")) {
    text = "更新できんかったので、直前の内容を表示しとるで。";
  }
  if (!text) return;
  todayParuruList.insertAdjacentHTML("beforeend", `
    <div class="today-paruru-error today-paruru-inline-warning">
      <p>${escapeHtml(text)}</p>
      <button class="secondary-button" type="button" data-notification-refresh>もう一回</button>
    </div>
  `);
}

function renderNotificationCandidates(items, totalCount, includeTomorrow = false, warnings = []) {
  const visibleItems = selectRollingNotificationItems(items, NOTIFICATION_DISPLAY_LIMIT, includeTomorrow);
  const unavailable = warnings.includes("calendar_events_unavailable") || warnings.includes("tomorrow_notifications_unavailable");
  const stale = warnings.includes("notification_refresh_failed");
  todayParuru.dataset.calendarState = unavailable ? "unavailable" : stale ? "stale" : items.some(isGoogleCalendarCandidate) ? "loaded" : "empty";
  if (visibleItems.length === 0) {
    setNotificationViewState(unavailable ? "loaded-partial" : "loaded-empty");
    setParuruSpeech(unavailable ? "error" : "noNotifications");
    todayParuru.classList.remove("is-hidden");
    todayParuruLine.classList.remove("is-hidden");
    todayParuruLine.textContent = includeTomorrow ? "今日・明日の予定とやること" : "今日の予定とやること";
    todayParuruList.innerHTML = `<p class="today-paruru-empty">${unavailable
      ? "Google Calendarの予定は未確認です。取得できた範囲のやることはありません。"
      : "表示対象の予定・やることはありません。"}</p>`;
    todayParuruAllButton.classList.add("is-hidden");
    return;
  }

  setNotificationViewState(unavailable ? "loaded-partial" : stale ? "loaded-stale" : "loaded-with-items");
  todayParuru.classList.remove("is-hidden");
  setParuruSpeech("idle", buildNotificationSummarySpeech(totalCount || visibleItems.length));
  todayParuruLine.textContent = formatParuruLine_(PARURU_MESSAGES.notification.loadedLine);
  todayParuruLine.classList.remove("is-hidden");
  todayParuruList.innerHTML = renderRollingNotificationItems(visibleItems, includeTomorrow) + renderNotificationMore(totalCount, visibleItems.length);
  todayParuruAllButton.classList.remove("is-hidden");
}

function selectRollingNotificationItems(items, limit, includeTomorrow) {
  const source = Array.isArray(items) ? items : [];
  if (!includeTomorrow || source.length <= limit) return source.slice(0, limit);
  const reserved = [];
  const todayItem = source.find((item) => item.rollingDay === "today");
  const tomorrowItem = source.find((item) => item.rollingDay === "tomorrow");
  if (todayItem) reserved.push(todayItem);
  if (tomorrowItem) reserved.push(tomorrowItem);
  const remaining = source.filter((item) => !reserved.includes(item));
  return [...remaining.slice(0, Math.max(0, limit - reserved.length)), ...reserved];
}

function renderRollingNotificationItems(items, includeTomorrow) {
  const nonCalendar = items.filter((item) => !isGoogleCalendarCandidate(item));
  const todayCalendar = items.filter((item) => item.rollingDay === "today");
  const tomorrowCalendar = items.filter((item) => item.rollingDay === "tomorrow");
  let html = nonCalendar.map(renderNotificationItem).join("");
  if (!includeTomorrow) {
    return html + todayCalendar.map(renderNotificationItem).join("");
  }
  if (todayCalendar.length > 0) html += renderCalendarGroup("今日の残り", todayCalendar);
  if (tomorrowCalendar.length > 0) html += renderCalendarGroup("明日の予定", tomorrowCalendar);
  return html;
}

function renderCalendarGroup(label, items) {
  return `<section class="today-paruru-group" aria-label="${escapeHtml(label)}">
    <h3 class="today-paruru-group-title">${escapeHtml(label)}</h3>
    ${items.map(renderNotificationItem).join("")}
  </section>`;
}

function setNotificationViewState(stateName) {
  todayParuru.dataset.state = stateName;
}

function buildNotificationSummarySpeech(count) {
  const safeCount = Number.isFinite(Number(count)) ? Number(count) : 0;
  if (safeCount <= 1) {
    return formatParuruLine_(PARURU_MESSAGES.speech.notificationOne);
  }
  return formatParuruLine_(PARURU_MESSAGES.speech.notificationMany(safeCount));
}

function renderNotificationItem(item) {
  const level = normalizeNotificationLevel(item.notificationLevel);
  const labels = (item.reasons || []).slice(0, 2).map(renderNotificationReasonLabel).join("");
  const healthAttributes = item.virtual && item.healthAction === "daily"
    ? ` data-health-action="daily" data-health-slot="${escapeHtml(item.healthSlot || "")}"`
    : "";
  return `
    <button class="today-paruru-item today-paruru-${escapeHtml(level)}" type="button" data-notification-id="${escapeHtml(item.id)}"${healthAttributes}>
      <span class="today-paruru-badges">
        ${renderNotificationLevelBadge(level)}
        ${labels}
      </span>
      <span class="today-paruru-message">${escapeHtml(buildTodayDisplayLine(item))}</span>
    </button>
  `;
}

function buildTodayDisplayLine(item) {
  const title = item.title || item.memo?.slice(0, 20) || formatParuruLine_(PARURU_MESSAGES.notification.fallback);
  const reasons = item.reasons || [];

  if (normalizeType(item.type) === "shopping") {
    if (reasons.includes("overdue")) return `期限超過 ${title}`;
    if (reasons.includes("due_today")) return `今日まで ${title}`;
    if (reasons.includes("due_tomorrow")) return `明日まで ${title}`;
    if (reasons.includes("due_within_7_days")) return `1週間以内 ${title}`;
  }

  if (reasons.includes("overdue")) {
    return `期限切れ ${title}`;
  }

  if (reasons.includes("event_today_timed")) {
    return `${formatTimeJa(item.eventStartTime)} ${formatMemberPrefix(item)}${title}`.trim();
  }

  if (reasons.includes("event_today")) {
    return `今日 ${formatMemberPrefix(item)}${title}`;
  }

  if (reasons.includes("calendar_event_today_timed")) {
    return `${formatTimeJa(item.eventStartTime)} ${formatMemberPrefix(item)}${item.cleanTitle || title}`.trim();
  }

  if (reasons.includes("calendar_event_today")) {
    return `今日 ${formatMemberPrefix(item)}${item.cleanTitle || title}`;
  }

  if (reasons.includes("due_today_timed")) {
    return `${formatTimeJa(item.dueTime)}まで ${title}`.trim();
  }

  if (reasons.includes("due_today")) {
    return `今日中 ${title}`;
  }

  if (reasons.includes("reminder_today")) {
    const reminderTime = formatTimeJa(getReminderTimeValue(item));
    return `${reminderTime || "今日"} ${title}`.trim();
  }

  if (reasons.includes("followup_required")) {
    return `要確認 ${title}`;
  }

  return item.message || title;
}

function formatMemberPrefix(item) {
  const label = String(item.memberLabel || "").trim();
  if (!label || label === "未分類") {
    return "";
  }
  return `${label}・`;
}

function renderNotificationMore(totalCount, visibleCount) {
  const rest = Math.max(0, totalCount - visibleCount);
  if (rest <= 0) {
    return "";
  }

  return `<p class="today-paruru-more">${escapeHtml(PARURU_MESSAGES.notification.more(rest))}</p>`;
}

function renderNotificationLevelBadge(level) {
  const labels = {
    critical: "重要",
    high: "要確認",
    normal: "通常",
  };
  return `<span class="today-paruru-badge level-${escapeHtml(level)}">${escapeHtml(labels[level] || "通常")}</span>`;
}

function renderNotificationReasonLabel(reason) {
  const labels = {
    overdue: "期限切れ",
    event_today_timed: "予定",
    event_today: "予定",
    calendar_event_today_timed: "予定",
    calendar_event_today: "予定",
    due_today: "今日締切",
    due_today_timed: "今日締切",
    due_tomorrow: "明日まで",
    due_within_7_days: "1週間以内",
    reminder_today: "通知",
    followup_required: "確認待ち",
    urgent: "至急",
    high_priority: "High",
  };
  const label = labels[reason];
  return label ? `<span class="today-paruru-badge reason-${escapeHtml(reason)}">${escapeHtml(label)}</span>` : "";
}

function normalizeNotificationLevel(level) {
  return ["critical", "high", "normal"].includes(level) ? level : "normal";
}

function renderInboxList(items) {
  if (items.length === 0) {
    inboxList.innerHTML = `<div class="empty-state">今日はまだ何も預かってないよ。</div>`;
    return;
  }

  inboxList.innerHTML = items.map((item) => `
    <article class="inbox-card ${isFollowupNeeded(item) ? "has-followup" : ""}" data-id="${escapeHtml(item.id)}" data-type="${escapeHtml(normalizeType(item.type))}" data-category="${escapeHtml(item.category || "未分類")}" data-priority="${escapeHtml(normalizePriority(item.priority))}" data-followup="${isFollowupNeeded(item) ? "true" : "false"}" data-has-due="${item.dueDate ? "true" : "false"}" data-has-event="${item.eventStart ? "true" : "false"}">
      <div class="card-main">
        <h2>${escapeHtml(item.title || item.memo?.slice(0, 20) || "無題")}</h2>
        ${renderFollowupBadge(item)}
      </div>
      <div class="card-meta">
        <span class="category-chip" style="--category-color: ${getCategoryColor(item.category)}">${escapeHtml(item.category || "未分類")}</span>
        ${renderPriorityChip(item.priority)}
        ${renderTypeChip(item.type)}
        ${renderCalendarStatusChip(item)}
      </div>
      ${renderScheduleLine(item)}
      ${renderFollowupLine(item)}
      ${renderAiSummary(item)}
      <time class="card-created">登録: ${escapeHtml(formatCreatedAt(item.createdAt))}</time>
    </article>
  `).join("");
}

function renderPriorityChip(priority) {
  const normalized = normalizePriority(priority);
  return `<span class="priority-chip priority-${escapeHtml(normalized)}">${escapeHtml(normalized)}</span>`;
}

function renderTypeChip(type) {
  const normalized = normalizeType(type);
  const label = TYPE_LABELS[normalized] || "メモ";
  return `<span class="type-chip type-${escapeHtml(normalized)}">${escapeHtml(label)}</span>`;
}

function renderCalendarStatusChip(item) {
  const status = normalizeCalendarSyncStatus(item.calendarSyncStatus);
  if (status === "synced" && item.calendarEventId) {
    return `<span class="calendar-status-chip calendar-status-synced">カレンダー登録済み</span>`;
  }

  if (status === "update_required" && item.calendarEventId) {
    return `<span class="calendar-status-chip calendar-status-update-required">カレンダー更新待ち</span>`;
  }

  if (status === "failed") {
    return `<span class="calendar-status-chip calendar-status-failed">カレンダー連携エラー</span>`;
  }

  if (shouldShowCalendarCandidate(item)) {
    return `<span class="calendar-status-chip calendar-status-pending">カレンダー未登録</span>`;
  }

  return "";
}

function renderFollowupBadge(item) {
  if (!isFollowupNeeded(item)) {
    return "";
  }

  return `<span class="followup-badge">確認待ち</span>`;
}

function renderScheduleLine(item) {
  const type = normalizeType(item.type);
  const statusLabel = getDueStatusLabel(item);

  if (type === "task" && item.dueDate) {
    const dueText = formatItemDateTime(item);
    const status = statusLabel ? `<span class="date-status date-status-${escapeHtml(statusLabel.key)}">${escapeHtml(statusLabel.label)}</span>` : "";
    return `<p class="card-schedule">${status}<span>締切: ${escapeHtml(dueText)}</span></p>`;
  }

  if (type === "event" && item.eventStart) {
    return `<p class="card-schedule"><span>予定: ${escapeHtml(formatItemDateTime(item))}</span></p>`;
  }

  if (type === "reminder" && getReminderDateValue(item)) {
    return `<p class="card-schedule"><span>通知: ${escapeHtml(formatItemDateTime(item))}</span></p>`;
  }

  if (type === "shopping") {
    return `<p class="card-schedule subtle">買い物リスト</p>`;
  }

  return "";
}

function renderFollowupLine(item) {
  if (!isFollowupNeeded(item) || !item.followupQuestion) {
    return "";
  }

  return `<p class="card-followup-question">${escapeHtml(item.followupQuestion)}</p>`;
}

function renderAiSummary(item) {
  if (!item.aiSummary) {
    return "";
  }

  return `<p class="card-summary">${escapeHtml(item.aiSummary)}</p>`;
}

function sortInboxItemsNewestFirst(items) {
  return items
    .map((item, index) => ({
      item,
      index,
      createdAt: parseSortableDateValue(item.createdAt),
      updatedAt: parseSortableDateValue(item.updatedAt),
    }))
    .sort((a, b) => {
      if (a.createdAt !== null && b.createdAt !== null && a.createdAt !== b.createdAt) {
        return b.createdAt - a.createdAt;
      }

      if (a.updatedAt !== null && b.updatedAt !== null && a.updatedAt !== b.updatedAt) {
        return b.updatedAt - a.updatedAt;
      }

      if (a.updatedAt !== b.updatedAt) {
        return (b.updatedAt ?? -Infinity) - (a.updatedAt ?? -Infinity);
      }

      return a.index - b.index;
    })
    .map((entry) => entry.item);
}

function isInboxItem(item) {
  const status = normalizeInboxStatus(item && item.status);
  return status !== "completed" && status !== "deleted";
}

function normalizeInboxStatus(status) {
  const normalized = String(status || "").trim().toLowerCase();
  if (!normalized || normalized === "inbox") {
    return "inbox";
  }
  if (["done", "complete", "completed"].includes(normalized)) {
    return "completed";
  }
  if (["delete", "deleted", "trash", "trashed"].includes(normalized)) {
    return "deleted";
  }
  return "active";
}

function normalizeType(type) {
  const normalized = String(type || "note").trim().toLowerCase();
  if (["買い物", "purchase", "buy"].includes(normalized)) {
    return "shopping";
  }
  return Object.prototype.hasOwnProperty.call(TYPE_LABELS, normalized) ? normalized : "note";
}

function normalizePriority(priority) {
  const normalized = String(priority || "Normal").trim();
  return Object.prototype.hasOwnProperty.call(PRIORITY_ORDER, normalized) ? normalized : "Normal";
}

function normalizeCalendarSyncStatus(status) {
  const normalized = String(status || "").trim().toLowerCase();
  const allowed = ["not_required", "pending", "synced", "failed", "update_required", "deleted"];
  return allowed.includes(normalized) ? normalized : "";
}

function renderDetailCalendarStatus(item) {
  const status = normalizeCalendarSyncStatus(item.calendarSyncStatus);
  const chip = renderCalendarStatusChip(item);
  const messages = {
    pending: PARURU_MESSAGES.calendarStatus.pending,
    synced: PARURU_MESSAGES.calendarStatus.synced,
    update_required: PARURU_MESSAGES.calendarStatus.update_required,
    failed: item.calendarLastError || PARURU_MESSAGES.calendarStatus.failed,
  };

  if (!chip && !messages[status]) {
    detailCalendarStatus.classList.add("is-hidden");
    detailCalendarStatus.innerHTML = "";
    return;
  }

  detailCalendarStatus.innerHTML = `${chip}<span>${escapeHtml(messages[status] || "")}</span>`;
  detailCalendarStatus.className = `detail-calendar-status detail-calendar-status-${escapeHtml(status || "none")}`;
}

async function openNotificationDetail(id) {
  if (!id) {
    return;
  }

  const candidate = notificationCandidatesState.items.find((item) => item.id === id);
  if (candidate?.sourceType === "google_calendar") {
    showTemporaryParuruMessage("カレンダー予定は表示だけやで。変更はGoogleカレンダー側でお願いな。", "");
    return;
  }

  if (!inboxItems.some((item) => item.id === id)) {
    try {
      inboxItems = await fetchInboxItems();
    } catch (error) {
      showMessage(PARURU_MESSAGES.action.detailOpenFailed, "error");
      return;
    }
  }

  openDetail(id);
}

function openDetail(id) {
  const item = inboxItems.find((entry) => entry.id === id);
  if (!item) {
    return;
  }

  selectedItemId = id;
  editId.value = item.id;
  editTitle.value = item.title || item.memo?.slice(0, 20) || "";
  editMemo.value = item.memo || "";
  editCategory.value = item.category || "未分類";
  editPriority.value = item.priority || "Normal";
  editType.value = normalizeType(item.type);
  editStatus.value = normalizeEditableStatus(item.status);
  editDueDate.value = normalizeDateInputValue(item.dueDate);
  editDueTime.value = normalizeTimeLabel(item.dueTime);
  editEventStart.value = normalizeDateInputValue(item.eventStart);
  editEventStartTime.value = normalizeTimeLabel(item.eventStartTime);
  editEventEnd.value = normalizeDateInputValue(item.eventEnd);
  editEventEndTime.value = normalizeTimeLabel(item.eventEndTime);
  editReminderDate.value = getReminderDateValue(item);
  editReminderTime.value = getReminderTimeValue(item);
  originalEditDueDate = normalizeDateInputValue(item.dueDate);
  shoppingTimingTouched = false;
  editShoppingTiming.value = classifyShoppingTiming(originalEditDueDate);
  updateEditFormVisibility();
  renderDetailCalendarStatus(item);
  renderFollowupPanel("detail", item);
  renderCalendarSyncPanel("detail", item);
  detailDialog.showModal();
}

function updateEditFormVisibility() {
  const type = normalizeType(editType.value);
  const isShopping = type === "shopping";
  const isTask = type === "task";
  if (inboxShareShopping) inboxShareShopping.hidden = !(isShopping && isViewAllowed_("shopping"));
  editShoppingPanel.hidden = !isShopping;
  editDuePanel.hidden = !(isTask || (isShopping && editShoppingTiming.value === "custom"));
  editDueDateField.hidden = !(isTask || (isShopping && editShoppingTiming.value === "custom"));
  editDueTimeField.hidden = !isTask;
  editEventPanel.hidden = type !== "event";
  editReminderPanel.hidden = type !== "reminder";
  editDueDateLabel.textContent = isShopping ? "買う日" : "締切日";
}

function buildEditUpdatePayload(base) {
  const payload = { ...base };
  const type = normalizeType(editType.value);
  if (type === "task") {
    payload.dueDate = normalizeDateInputValue(editDueDate.value);
    payload.dueTime = normalizeTimeLabel(editDueTime.value);
  } else if (type === "event") {
    payload.eventStart = normalizeDateInputValue(editEventStart.value);
    payload.eventStartTime = normalizeTimeLabel(editEventStartTime.value);
    payload.eventEnd = normalizeDateInputValue(editEventEnd.value);
    payload.eventEndTime = normalizeTimeLabel(editEventEndTime.value);
  } else if (type === "reminder") {
    payload.remindAt = buildReminderAtValue(editReminderDate.value, editReminderTime.value);
  } else if (type === "shopping" && shoppingTimingTouched) {
    payload.dueDate = getShoppingDueDate(editShoppingTiming.value, editDueDate.value);
    if (editShoppingTiming.value === "none") {
      payload.dueTime = "";
    }
  }
  return payload;
}

function classifyShoppingTiming(dueDate, todayParts = getTodayTokyoParts()) {
  const normalized = normalizeDateInputValue(dueDate);
  if (!normalized) return "none";
  const dueParts = parseYmd(normalized);
  if (!dueParts) return "custom";
  const dueDay = getDateOnlyEpochDay(dueParts);
  const today = getDateOnlyEpochDay(todayParts);
  if (dueDay === today) return "today";
  if (dueDay === today + 1) return "tomorrow";
  if (dueDay >= today + 2 && dueDay <= today + 7) return "within_7_days";
  return "custom";
}

function getShoppingDueDate(timing, customDate, todayParts = getTodayTokyoParts()) {
  const today = getDateOnlyEpochDay(todayParts);
  if (timing === "today") return epochDayToYmd(today);
  if (timing === "tomorrow") return epochDayToYmd(today + 1);
  if (timing === "within_7_days") return epochDayToYmd(today + 7);
  if (timing === "custom") return normalizeDateInputValue(customDate);
  return "";
}

function setSending(isSending, statusText = "", route = "") {
  isSubmitting = isSending;
  askPaluruButton.disabled = isSending;
  saveToPaluruButton.disabled = isSending;
  renderHomeInputActionButtons(isSending ? (route === "save" ? "register" : "consult") : "");
}

function setParuruState(stateName, options = {}) {
  const state = PARURU_STATES[stateName] || PARURU_STATES.normal;
  paruruImage.src = state.image;
  setParuruSpeech(state.speech, state.line);

  if (options.showStatus) {
    showMessage(formatParuruLine_(state.line), state.messageType || "");
  }
}

function setParuruSpeech(stateName = "idle", customLine = "") {
  const line = customLine || PARURU_MESSAGES.speech[stateName] || PARURU_MESSAGES.speech.idle;
  paruruLine.textContent = formatParuruLine_(line);
}

function formatParuruLine_(template) {
  return formatAddressedLine_(template, activeMembershipContext?.addressTerms?.paruru);
}

function formatAddressedLine_(template, address) {
  const text = String(template || "");
  const normalizedAddress = String(address || "").trim();
  if (normalizedAddress) return text.split("{{address}}").join(normalizedAddress);
  return text.replace(/(?:、|\s)?\{\{address\}\}(?:、|\s)?/g, "");
}

function resetParuruSpeechSoon(delay = 4500) {
  window.clearTimeout(resetParuruSpeechSoon.timer);
  resetParuruSpeechSoon.timer = window.setTimeout(() => {
    if (activeView === "home" && !isSubmitting && !memoInput.value.trim()) {
      setParuruSpeech("idle");
    }
  }, delay);
}

function showParuruMessage(line, type, imageState = "normal") {
  const state = PARURU_STATES[imageState] || PARURU_STATES.normal;
  paruruImage.src = state.image;
  setParuruSpeech("idle", line);
  showMessage(formatParuruLine_(line), type || "");
}

function showTemporaryParuruMessage(line, type, imageState = "normal") {
  showParuruMessage(line, type, imageState);
  resetParuruSpeechSoon();
}

function revealPanelIfNeeded(panel) {
  if (!panel || panel.classList.contains("is-hidden") || isElementMostlyVisible(panel)) {
    return;
  }

  requestAnimationFrame(() => {
    panel.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  });
}

function isElementMostlyVisible(element) {
  const rect = element.getBoundingClientRect();
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
  const visibleTop = Math.max(rect.top, 0);
  const visibleBottom = Math.min(rect.bottom, viewportHeight);
  const visibleHeight = Math.max(0, visibleBottom - visibleTop);
  return visibleHeight >= Math.min(rect.height * 0.72, 160);
}

function showSuccessResult(result) {
  const item = result?.item;
  homeShoppingDraft = item && normalizeType(item.type) === "shopping" && isViewAllowed_("shopping") ? item : null;
  if (homeShareShopping) homeShareShopping.hidden = !homeShoppingDraft;
  const followupQuestion = item?.followupQuestion;
  setParuruState("success", { showStatus: true });

  if (isFollowupNeeded(item) && followupQuestion) {
    setParuruSpeech("followup");
    showMessage(`確認したいこと: ${followupQuestion}`, "success");
    renderFollowupPanel("home", item);
  } else {
    hideFollowupPanel("home");
  }

  renderCalendarSyncPanel("home", item);
}

function resetExplicitSelectionState() {
  categoryExplicitlySelected = false;
  priorityExplicitlySelected = false;
}

function getSelectedPriority() {
  return new FormData(form).get("priority") || DEFAULT_PRIORITY;
}

function showMessage(text, type) {
  message.textContent = text;
  message.className = type ? `message ${type}` : "message";
}

function clearAgentFormMessage() {
  showMessage("", "");
}

function isLikelyHomeAgentQuery(text) {
  const value = String(text || "").trim();
  if (!value) {
    return false;
  }

  if (HOME_AGENT_MEMO_PRIORITY_PATTERNS.some((pattern) => pattern.test(value))) {
    return false;
  }

  return HOME_AGENT_QUESTION_PATTERNS.some((pattern) => pattern.test(value));
}

function isLikelyAgentChatQuery(text) {
  const value = String(text || "").trim();
  if (!value || HOME_AGENT_MEMO_PRIORITY_PATTERNS.some((pattern) => pattern.test(value))) {
    return false;
  }
  return AGENT_CHAT_HOME_STATE_PATTERNS.some((pattern) => pattern.test(value));
}

function isRoomTemperatureReadQuery(text) {
  const value = String(text || "").trim();
  return Boolean(resolveAgentRoomHint(value)) && /(?:温度|おんど|何度|何℃|湿度|室温)/.test(value);
}

function isAirconReadQuery(text) {
  const value = String(text || "").trim();
  if (!value || isAirconCommandRequest(value)) {
    return false;
  }
  return AGENT_CHAT_AIRCON_READ_PATTERNS.some((pattern) => pattern.test(value));
}

function isAirconCommandRequest(text) {
  const value = String(text || "").trim();
  return Boolean(value) && HOME_AGENT_AIRCON_COMMAND_PATTERNS.some((pattern) => pattern.test(value));
}

function isAutomationControlRequest(text) {
  const value = String(text || "").trim();
  return Boolean(value) && AGENT_AUTOMATION_CONTROL_PATTERNS.some((pattern) => pattern.test(value));
}

function isAirconOperationRequest(text) {
  const value = String(text || "").trim();
  return Boolean(value) && !isAutomationControlRequest(value) && isAirconCommandRequest(value);
}

function isExplicitAgentMemoRequest(text) {
  return EXPLICIT_AGENT_MEMO_REQUEST_PATTERN.test(String(text || "").trim());
}

function isCalendarWriteRequest(text) {
  return CALENDAR_WRITE_PATTERN.test(String(text || "").trim());
}

function isCalendarReadQuery(text) {
  const value = String(text || "").trim();
  if (!value || isCalendarWriteRequest(value) || isLegacyHomeAgentPriorityQuery(value)) {
    return false;
  }
  if (CALENDAR_NEXT_SEVEN_DAYS_PATTERN.test(value)) {
    return true;
  }
  if (!CALENDAR_READ_TOPIC_PATTERN.test(value)) {
    return false;
  }
  if (CALENDAR_READ_CONTEXT_PATTERN.test(value)) {
    return true;
  }
  if (/何時から/.test(value)) {
    const subject = value.replace(/[？?。!！\s]/g, "").replace(/(?:は)?何時から(?:ですか)?/, "");
    return subject.length >= 2;
  }
  return false;
}

function isTodayParuruQuery(text) {
  const value = String(text || "").trim();
  if (!value || isCalendarWriteRequest(value)) return false;
  // Today Paruru owns Calendar + Inbox aggregate requests, not Calendar-only
  // schedule questions.  Keep the existing aggregate markers here so the
  // Calendar read predicate can own "今日の予定" without adding a new router.
  return /今日\s*(?:の)?\s*何(?:が|か)?ある/.test(value)
    || (value.includes("今日") && value.includes("やること"));
}

function isWeatherQuery(text) {
  return WEATHER_QUERY_PATTERN.test(String(text || "").trim());
}

function isLegacyHomeAgentPriorityQuery(text) {
  const value = String(text || "").trim();
  // Air-conditioner requests are always routed through Agent Chat.  The
  // remaining legacy path is intentionally limited to the out-of-scope
  // school/lunch helpers until they are migrated separately.
  return Boolean(value) && LEGACY_HOME_AGENT_PRIORITY_PATTERNS.some((pattern) => pattern.test(value));
}

function normalizeHomeAgentResult(response) {
  const result = response?.result || response?.data || response?.item || {};
  return {
    ...result,
    actionCandidates: result.actionCandidates || response?.actionCandidates || [],
    warnings: result.warnings || response?.warnings || [],
    signageMessage: result.signageMessage || response?.signageMessage || "",
  };
}

function renderHomeAgentLoading(messageText) {
  homeAgentCard.classList.remove("is-hidden");
  homeAgentCard.setAttribute("aria-busy", "true");
  homeAgentRetryButton.classList.add("is-hidden");
  const text = String(messageText || "ぱるるが家の様子を見てる…");
  homeAgentContent.innerHTML = `<p class="home-agent-empty">${escapeHtml(text)}</p>`;
}

function renderHomeAgentError(options = {}) {
  homeAgentCard.classList.remove("is-hidden");
  homeAgentCard.setAttribute("aria-busy", "false");
  homeAgentRetryButton.classList.toggle("is-hidden", options.retryable !== true);
  const text = String(options.message || PARURU_MESSAGES.action.homeAgentError);
  homeAgentContent.innerHTML = `<p class="home-agent-error">${escapeHtml(text)}</p>`;
}

function hideHomeAgentCard() {
  homeAgentCard.classList.add("is-hidden");
  homeAgentCard.setAttribute("aria-busy", "false");
  homeAgentContent.innerHTML = "";
  homeAgentRetryButton.classList.add("is-hidden");
  clearAgentFormMessage();
}

function renderHomeAgentResult(result) {
  homeAgentCard.classList.remove("is-hidden");
  homeAgentCard.setAttribute("aria-busy", "false");
  homeAgentRetryButton.classList.add("is-hidden");

  const sections = [
    renderHomeAgentSummary(result.summary),
    renderHomeAgentScheduleSection(result.schedule),
    renderHomeAgentSchoolSection(result.school),
    renderHomeAgentLunchSection(result.lunch),
    renderHomeAgentWeatherSection(result.weather),
    renderHomeAgentRoomClimateSection(result.roomClimate),
    renderHomeAgentClimateTrendSection(result.climateTrend),
    renderHomeAgentClimateOverviewSection(result.roomClimateOverview),
    renderHomeAgentRoomAlertsSection(result.roomClimateAlerts),
    renderHomeAgentProposalSection(result.proposal),
    renderHomeAgentListSection("持ち物", result.suggestedItems),
    renderHomeAgentListSection("通知候補", result.notificationCandidates),
    renderHomeAgentWarnings(result.warnings),
    renderHomeAgentActions(result),
  ].filter(Boolean);

  homeAgentContent.innerHTML = sections.length > 0
    ? sections.join("")
    : `<p class="home-agent-empty">見られる情報はなかったよ。</p>`;
}

function renderAgentChatReply(reply) {
  renderHomeAgentResult({ summary: reply });
}

function renderHomeAgentSummary(summary) {
  if (!String(summary || "").trim()) {
    return "";
  }
  return `<p class="home-agent-summary">${escapeHtml(summary)}</p>`;
}

function renderHomeAgentListSection(title, value) {
  const items = normalizeHomeAgentList(value);
  if (items.length === 0) {
    return "";
  }

  return renderHomeAgentSection(title, items);
}

function renderHomeAgentSection(title, items) {
  if (!Array.isArray(items) || items.length === 0) {
    return "";
  }

  return `
    <section class="home-agent-section">
      <h2>${escapeHtml(title)}</h2>
      <ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
    </section>
  `;
}

function renderHomeAgentScheduleSection(schedule) {
  const items = normalizeHomeAgentList(schedule);
  return renderHomeAgentSection("予定", items);
}

function renderHomeAgentSchoolSection(school) {
  if (!school) {
    return "";
  }

  if (typeof school === "string") {
    const text = school.trim();
    return text ? renderHomeAgentSection("学校", [text]) : "";
  }

  const items = [];
  if (school.isSchoolDay === true) {
    items.push("学校あり");
  } else if (school.isSchoolDay === false) {
    items.push("学校なし");
  }

  normalizeHomeAgentList(school.events).forEach((eventText) => {
    if (eventText) {
      items.push(eventText);
    }
  });

  return renderHomeAgentSection("学校", items);
}

function renderHomeAgentLunchSection(lunch) {
  if (!lunch) {
    return "";
  }

  if (typeof lunch === "string") {
    const text = lunch.trim();
    return text ? renderHomeAgentSection("給食", [text]) : "";
  }

  const status = String(lunch.status || "").trim();
  if (status === "available" && String(lunch.menu || "").trim()) {
    return renderHomeAgentSection("給食", [String(lunch.menu).trim()]);
  }
  if (status === "no_lunch") {
    return renderHomeAgentSection("給食", ["給食なし"]);
  }
  if (status === "no_data" || status === "data_missing") {
    return renderHomeAgentSection("給食", ["給食データなし"]);
  }

  return "";
}

function renderHomeAgentWeatherSection(weather) {
  if (!weather) {
    return "";
  }

  if (typeof weather === "string") {
    const text = weather.trim();
    return text ? renderHomeAgentSection("天気", [text]) : "";
  }

  const items = [];
  const weatherText = String(weather.weather || weather.condition || "").trim();
  if (weatherText) {
    items.push(weatherText);
  }

  const currentTemperature = formatHomeAgentTemperature(weather.currentTemperature ?? weather.temperature);
  const minTemperature = formatHomeAgentTemperature(weather.minTemperature);
  const maxTemperature = formatHomeAgentTemperature(weather.maxTemperature);
  if (currentTemperature) {
    items.push(currentTemperature);
  } else if (minTemperature && maxTemperature) {
    items.push(`${minTemperature}〜${maxTemperature}`);
  } else if (maxTemperature) {
    items.push(`最高${maxTemperature}`);
  } else if (minTemperature) {
    items.push(`最低${minTemperature}`);
  }

  const precipitation = formatHomeAgentPercent(weather.precipitationProbability ?? weather.precipitation);
  if (precipitation) {
    items.push(`降水確率${precipitation}`);
  }

  return renderHomeAgentSection("天気", items.slice(0, 3));
}

function renderHomeAgentRoomClimateSection(climate) {
  if (!climate) {
    return "";
  }
  const items = [];
  if (climate.displayName) items.push(`部屋: ${climate.displayName}`);
  if (climate.temperature !== "" && climate.temperature != null) items.push(`温度: ${climate.temperature}℃`);
  if (climate.humidity !== "" && climate.humidity != null) items.push(`湿度: ${climate.humidity}％`);
  if (climate.measuredAt) items.push(`取得: ${climate.measuredAt}`);
  if (climate.comfortLabel) items.push(`ひとこと: ${climate.comfortLabel}`);
  if (climate.currentAirconState && (climate.currentAirconState.power || climate.currentAirconState.mode)) {
    const aircon = climate.currentAirconState;
    items.push(`エアコン: ${[aircon.power, aircon.mode, aircon.temperature ? `${aircon.temperature}℃` : ""].filter(Boolean).join(" ")}`);
  }
  if (climate.activePause) {
    items.push(`自動制御: 一時停止中${climate.activePause.expiresAt ? ` (${climate.activePause.expiresAt}まで)` : ""}`);
  }
  return renderHomeAgentSection("部屋の状態", items);
}

function renderHomeAgentRoomAlertsSection(alerts) {
  const items = normalizeHomeAgentList(alerts);
  return renderHomeAgentSection("気になる部屋", items);
}

function renderHomeAgentClimateTrendSection(trend) {
  if (!trend) {
    return "";
  }
  const items = [];
  if (trend.sampleCount !== undefined) items.push(`サンプル: ${trend.sampleCount}件`);
  if (trend.latestTemperature !== "" && trend.latestTemperature != null) items.push(`最新: ${formatHomeAgentTemperature(trend.latestTemperature)}`);
  if (trend.delta !== "" && trend.delta != null) items.push(`変化: ${trend.delta}℃`);
  if (trend.trend) items.push(`傾向: ${formatHomeAgentTrendLabel(trend.trend)}${trend.trendRate !== "" && trend.trendRate != null ? ` (${trend.trendRate}℃/10分)` : ""}`);
  if (trend.measuredFrom || trend.measuredTo) items.push(`${trend.measuredFrom || ""} - ${trend.measuredTo || ""}`);
  return renderHomeAgentSection("温度傾向", items.slice(0, 5));
}

function renderHomeAgentClimateOverviewSection(overview) {
  if (!overview || !Array.isArray(overview.rooms) || overview.rooms.length === 0) {
    return "";
  }
  const items = overview.rooms.slice(0, 3).map((room) => {
    const parts = [
      room.displayName || room.roomId || "部屋",
      formatHomeAgentTemperature(room.temperature),
      formatHomeAgentPercent(room.humidity),
      room.stateLabel || (room.state ? formatHomeAgentClimateStateLabel(room.state) : ""),
      room.actionComment || "",
    ].filter(Boolean);
    return parts.join(" / ");
  });
  return renderHomeAgentSection("家の温度", items);
}
function renderHomeAgentProposalSection(proposal) {
  if (!proposal) {
    return "";
  }
  const items = [];
  if (proposal.displayName) items.push(`対象: ${proposal.displayName}`);
  if (proposal.action === "set_aircon") {
    const mode = proposal.mode === "heat" ? "暖房" : proposal.mode === "dry" ? "除湿" : "冷房";
    if (proposal.currentRoomTemp !== "" && proposal.currentRoomTemp != null) items.push(`現在室温: ${formatHomeAgentTemperature(proposal.currentRoomTemp)}`);
    if (proposal.humidity !== "" && proposal.humidity != null) items.push(`湿度: ${formatHomeAgentPercent(proposal.humidity)}`);
    if (proposal.trend) items.push(`傾向: ${formatHomeAgentTrendLabel(proposal.trend)}${proposal.trendRate !== "" && proposal.trendRate != null ? ` (${proposal.trendRate}℃/10分)` : ""}`);
    if (proposal.currentSetTemp !== "" && proposal.currentSetTemp != null) items.push(`現在設定: ${mode}${formatHomeAgentTemperature(proposal.currentSetTemp)}`);
    if (proposal.proposedSetTemp !== "" && proposal.proposedSetTemp != null) items.push(`提案設定: ${mode}${formatHomeAgentTemperature(proposal.proposedSetTemp)}`);
    if (proposal.durationMinutes) items.push(`継続時間: ${proposal.durationMinutes}分`);
    if (proposal.reason) items.push(`理由: ${formatHomeAgentProposalReason(proposal.reason)}`);
    items.push("終了後は通常の自動制御へ戻す想定やで。");
    items.push("この版では実操作も一時停止保存もまだしない。");  } else if (proposal.action === "pause_room_automation") {
    items.push(`自動制御を${proposal.expiresAt || "一時的に"}まで止める候補`);
  } else if (proposal.action === "resume_room_automation") {
    items.push("通常運転へ戻す候補");
  }
  items.push("確認するまで操作しないよ。");
  return renderHomeAgentSection("操作候補", items);
}

function renderHomeAgentWarnings(warnings) {
  const items = normalizeHomeAgentList(warnings);
  if (items.length === 0) {
    return "";
  }

  return `
    <section class="home-agent-section home-agent-warning-section">
      <h2>確認できんかったこと</h2>
      <ul>${items.map((item) => `<li class="home-agent-warning">${escapeHtml(item)}</li>`).join("")}</ul>
    </section>
  `;
}

function renderHomeAgentActions(result) {
  const actionCandidates = Array.isArray(result.actionCandidates) ? result.actionCandidates : [];
  if (actionCandidates.length > 0 && !canUseHomeControl_()) {
    return renderHomeAgentControlUnavailableNotice(true);
  }
  const nonSignageCandidates = actionCandidates.filter((candidate) => !isSignageActionCandidate(candidate));
  const candidate = findSignageActionCandidate(result.actionCandidates);
  if (!candidate && nonSignageCandidates.length === 0) {
    return "";
  }

  const buttons = [];
  if (candidate) {
    const messageText = getSignageMessage(result, candidate);
    buttons.push(`<button type="button" data-home-agent-signage="${escapeHtml(messageText)}">サイネージで知らせる</button>`);
  }
  nonSignageCandidates.forEach((actionCandidate) => {
    const encoded = encodeURIComponent(JSON.stringify(actionCandidate));
    buttons.push(`<button type="button" data-home-agent-action="${escapeHtml(encoded)}">${escapeHtml(getHomeAgentActionLabel(actionCandidate))}</button>`);
  });
  buttons.push(`<button class="secondary-button" type="button" data-home-agent-confirm-close>そのまま</button>`);
  return `<div class="home-agent-actions">${buttons.join("")}</div>`;
}

function renderHomeAgentControlUnavailableNotice(returnHtml = false) {
  const notice = `<p class="home-agent-empty home-agent-control-unavailable">この端末では家の状態確認だけ利用できます。</p>`;
  if (returnHtml) return notice;
  homeAgentContent.insertAdjacentHTML("beforeend", notice);
  pendingHomeAgentActionCandidate = null;
  return "";
}

function parseHomeAgentActionCandidate(encoded) {
  try {
    return JSON.parse(decodeURIComponent(encoded || ""));
  } catch (error) {
    debugLog("[Paruru] invalid Home Agent action candidate", error?.message || error);
    return null;
  }
}

function normalizeHomeAgentList(value) {
  if (!value) {
    return [];
  }

  if (Array.isArray(value)) {
    return value.map(formatHomeAgentValue).filter(Boolean);
  }

  const text = String(value).trim();
  return text ? [text] : [];
}

function formatHomeAgentValue(value) {
  if (value === null || typeof value === "undefined" || value === "") {
    return "";
  }
  if (typeof value === "object") {
    if (value.message) {
      return String(value.message).trim();
    }
    if (value.title) {
      const timeText = extractHomeAgentTime(value.start || value.startTime || value.time || "");
      return [timeText, value.title, value.location || ""].filter(Boolean).join(" ");
    }
    if (value.name) {
      return [value.name, value.value || ""].filter(Boolean).join(": ");
    }
    return "";
  }
  return String(value).trim();
}

function extractHomeAgentTime(value) {
  const text = String(value || "");
  const match = text.match(/(?:^|\s)(\d{1,2}:\d{2})/);
  return match ? match[1] : "";
}

function formatHomeAgentTemperature(value) {
  if (value === null || typeof value === "undefined" || value === "") {
    return "";
  }
  const text = String(value).trim();
  if (!text) {
    return "";
  }
  return /℃$/.test(text) ? text : `${text}℃`;
}

function formatHomeAgentPercent(value) {
  if (value === null || typeof value === "undefined" || value === "") {
    return "";
  }
  const text = String(value).trim();
  if (!text) {
    return "";
  }
  return /%|％$/.test(text) ? text : `${text}％`;
}

function formatHomeAgentTrendLabel(value) {
  const key = String(value || "").trim();
  if (key === "rising") return "上昇中";
  if (key === "falling") return "下降中";
  if (key === "stable") return "横ばい";
  if (key === "unknown") return "温度の動きはまだデータ不足";
  return key;
}

function formatHomeAgentClimateStateLabel(value) {
  const key = String(value || "").trim();
  const labels = {
    hot: "暑め",
    slightly_hot: "少し暑め",
    cold: "寒め",
    slightly_cold: "少し寒め",
    humid: "湿度高め",
    dry: "乾燥気味",
    stale: "センサー古め",
    comfortable: "快適",
    unknown: "データ不足",
    too_hot: "かなり暑い",
  };
  return labels[key] || "状態は確認中";
}

function formatHomeAgentProposalReason(value) {
  const key = String(value || "").trim();
  const labels = {
    above_target_and_rising: "目標より高く、まだ上がり気味",
    above_target_and_not_improving: "目標より高く、下がりきっていない",
    below_target_and_falling: "目標より低く、まだ下がり気味",
    hot: "暑いという体感",
    cold: "寒いという体感",
    stronger: "強めたいという指定",
    weaker: "弱めたいという指定",
    explicit_down: "1度下げる指定",
    explicit_up: "1度上げる指定",
  };
  return labels[key] || key;
}

function findSignageActionCandidate(candidates) {
  if (!Array.isArray(candidates)) {
    return null;
  }
  return candidates.find((candidate) => {
    return isSignageActionCandidate(candidate);
  }) || null;
}

function isSignageActionCandidate(candidate) {
  if (typeof candidate === "string") {
    return candidate === "createSignageAlert";
  }
  return candidate?.type === "createSignageAlert"
    || candidate?.action === "createSignageAlert"
    || candidate?.skill === "createSignageAlert";
}

function getHomeAgentActionLabel(candidate) {
  if (candidate?.actionLabel) return String(candidate.actionLabel);
  if (candidate?.command === "automation.pause") return "実行する";
  if (candidate?.command === "automation.resume") return "実行する";
  const skill = candidate?.skill || candidate?.action || "";
  if (skill === "setAirconOverride") return "この設定にする";
  if (skill === "pauseRoomAutomation") return "自動制御だけ止める";
  if (skill === "resumeRoomAutomation") return "通常運転に戻す";
  return "候補を確認する";
}

function getSignageMessage(result, candidate) {
  if (typeof candidate === "object") {
    return candidate.signageMessage
      || candidate.message
      || candidate.parameters?.message
      || candidate.payload?.message
      || result.signageMessage
      || result.summary
      || "";
  }
  return result.signageMessage || result.summary || "";
}

function renderSignageConfirmation(signageMessage) {
  const existing = homeAgentContent.querySelector("[data-home-agent-confirm]");
  if (existing) {
    existing.remove();
  }

  homeAgentContent.insertAdjacentHTML("beforeend", `
    <div class="home-agent-confirm" data-home-agent-confirm>
      <p>この内容をサイネージで読み上げる？</p>
      <p>${escapeHtml(signageMessage || "内容は未指定です。")}</p>
      <div class="home-agent-confirm-actions">
        <button class="secondary-button" type="button" data-home-agent-confirm-close>あとで</button>
      </div>
    </div>
  `);
  revealPanelIfNeeded(homeAgentCard);
}

function renderHomeAgentActionConfirmation(actionCandidate) {
  if (!canUseHomeControl_()) {
    pendingHomeAgentActionCandidate = null;
    renderHomeAgentControlUnavailableNotice();
    return;
  }
  const existing = homeAgentContent.querySelector("[data-home-agent-confirm]");
  if (existing) {
    existing.remove();
  }

  pendingHomeAgentActionCandidate = actionCandidate;
  const actionLabel = getHomeAgentActionLabel(actionCandidate);
  const skill = actionCandidate?.skill || actionCandidate?.action || actionCandidate?.command || "";
  const canExecute = (actionCandidate?.type === "homeAgentActionConfirmation" || actionCandidate?.type === "agentActionConfirmation")
    && isUuid(actionCandidate?.confirmationId)
    && isUuid(actionCandidate?.clientRequestId);
  const message = skill === "setAirconOverride"
      ? "この版ではエアコン温度変更はまだ未接続。押しても実操作もpause保存もしないよ。"
    : String(actionCandidate?.confirmationMessage || "この端末では操作を利用できんで。");
  const executeButton = skill === "setAirconOverride"
    ? `<button type="button" data-home-agent-action-unconnected>${escapeHtml(actionLabel)}</button>`
    : canExecute
    ? `<button type="button" data-home-agent-action-execute>${escapeHtml(actionLabel)}</button>`
    : "";

  homeAgentContent.insertAdjacentHTML("beforeend", `
    <div class="home-agent-confirm" data-home-agent-confirm>
      <p>この操作を実行する？</p>
      <p>${escapeHtml(message)}</p>
      <div class="home-agent-confirm-actions">
        <button class="secondary-button" type="button" data-home-agent-confirm-close>やめる</button>
        ${executeButton}
      </div>
    </div>
  `);
  revealPanelIfNeeded(homeAgentCard);
}

function hideSignageConfirmation() {
  homeAgentContent.querySelector("[data-home-agent-confirm]")?.remove();
  pendingHomeAgentActionCandidate = null;
}

async function cancelPendingHomeAgentAction() {
  const candidate = pendingHomeAgentActionCandidate;
  if (!canUseHomeControl_()) {
    hideSignageConfirmation();
    return;
  }
  if (!candidate || candidate.type !== "agentActionConfirmation") {
    hideSignageConfirmation();
    return;
  }
  const confirmPanel = homeAgentContent.querySelector("[data-home-agent-confirm]");
  const closeButton = confirmPanel?.querySelector("[data-home-agent-confirm-close]");
  if (closeButton) {
    closeButton.disabled = true;
    closeButton.textContent = "取り消し中…";
  }
  try {
    const response = await cancelAgentActionConfirmation(candidate);
    if (!response.success) {
      throw new Error(response.message || response.error?.message || "agent action cancel failed");
    }
    hideSignageConfirmation();
    hideHomeAgentCard();
    setParuruSpeech("idle", "やめといたで。");
  } catch (error) {
    debugLog("[Paruru] Agent action cancel failed", error?.message || error);
    if (closeButton) {
      closeButton.disabled = false;
      closeButton.textContent = "やめる";
    }
    if (confirmPanel && !confirmPanel.querySelector(".home-agent-error")) {
      confirmPanel.insertAdjacentHTML("beforeend", `<p class="home-agent-error">取り消しに失敗したで。期限切れまで実行せんようにしてな。</p>`);
    }
  }
}

async function executePendingHomeAgentAction() {
  const candidate = pendingHomeAgentActionCandidate;
  if (!candidate) {
    return;
  }
  if (!canUseHomeControl_()) {
    hideSignageConfirmation();
    return;
  }

  const confirmPanel = homeAgentContent.querySelector("[data-home-agent-confirm]");
  const executeButton = confirmPanel?.querySelector("[data-home-agent-action-execute]");
  if (executeButton) {
    executeButton.disabled = true;
    executeButton.textContent = "ちょっと待って。";
  }

  try {
    const response = candidate.type === "agentActionConfirmation"
      ? await executeAgentActionConfirmation(candidate)
      : await executeHomeAgentAction(candidate);
    if (!response.success && !["failed", "unknown"].includes(response.status)) {
      throw new Error(response.message || response.error?.message || "home agent action failed");
    }
    const result = response.result || {};
    const successMessage = formatAgentActionResult(response, result, candidate);
    pendingHomeAgentActionCandidate = null;
    homeAgentCard.classList.remove("is-hidden");
    homeAgentCard.setAttribute("aria-busy", "false");
    homeAgentRetryButton.classList.add("is-hidden");
    homeAgentContent.innerHTML = `
      <section class="home-agent-section home-agent-action-result">
        <p>${escapeHtml(successMessage)}</p>
      </section>
    `;
    if (response.status === "completed") {
      memoInput.value = "";
    }
    setParuruSpeech("idle", "直しといたよ。");
    revealPanelIfNeeded(homeAgentCard);
  } catch (error) {
    debugLog("[Paruru] Home Agent action failed", error?.message || error);
    if (confirmPanel && !confirmPanel.querySelector(".home-agent-error")) {
      confirmPanel.insertAdjacentHTML("beforeend", `<p class="home-agent-error">うまくいかんかった。もう一回だけ試して。</p>`);
    }
    if (executeButton) {
      executeButton.disabled = false;
      executeButton.textContent = getHomeAgentActionLabel(pendingHomeAgentActionCandidate);
    }
  }
}

function formatAgentActionResult(response, result, candidate) {
  if (response.status === "unknown") return "操作結果を確認できませんでした。自動では再実行せんで。もう一度操作する場合は、最初から頼んでな。";
  if (response.status === "failed") return "操作を受け付けられませんでした。自動では再実行せんで。";
  const command = String(candidate?.command || "");
  const roomLabel = String(candidate?.roomLabel || "").trim();
  const roomPrefix = roomLabel ? `${roomLabel}の` : "";
  if (command === "automation.pause") return "自動制御を一時停止しました";
  if (command === "automation.resume") return "自動制御を再開しました";
  if (command === "aircon.applySettings") return `${roomPrefix}エアコン設定の変更操作を受け付けました`;
  if (command === "aircon.power") return `${roomPrefix}エアコンの運転操作を受け付けました`;
  if (candidate?.type === "homeAgentActionConfirmation") {
    if (response.operation === "pause") return formatHomeAgentPauseSuccess(result);
    if (response.operation === "resume") return "通常運転に戻したよ。";
  }
  return "操作を受け付けました";
}

function formatHomeAgentPauseSuccess(result) {
  const pause = result.activePause || result.pause || {};
  if (pause.expiresAt) {
    return `自動制御は${pause.expiresAt}まで止めといたよ。`;
  }
  return "自動制御を一時停止したよ。";
}

function getHomeAgentSpeech(result) {
  if (String(result?.summary || "").trim()) {
    return PARURU_MESSAGES.speech.homeAgent;
  }
  return "見られる分だけ見といたよ。";
}

async function submitFollowupAnswer(target) {
  const state = getFollowupUi(target);
  const payload = buildFollowupPayload(state);

  if (!payload) {
    focusFirstFollowupInput(state);
    return;
  }

  setFollowupSubmitting(target, true);
  try {
    const result = await answerFollowup(payload);
    completeFollowupUiAfterSuccess(target, state);
    updateLocalItem(result.item);
    if (target === "detail" && result.item) {
      renderFollowupPanel("detail", result.item);
    }
    if (activeView === "inbox") {
      await loadInbox({ quiet: true });
    }
    await loadNotificationCandidates({ force: true });
    showTemporaryParuruMessage("よし、これで分かった。", "success", "success");
  } catch (error) {
    setParuruState("error", { showStatus: true });
    showMessage(PARURU_MESSAGES.action.followupError, "error");
  } finally {
    setFollowupSubmitting(target, false);
  }
}

function renderFollowupPanel(target, item) {
  const state = getFollowupUi(target);
  if (!isFollowupNeeded(item) || !item?.followupQuestion) {
    hideFollowupPanel(target);
    return;
  }

  state.panel.dataset.itemId = item.id;
  state.panel.dataset.inputType = normalizeFollowupInputType(item.followupInputType, item.followupQuestion);
  state.panel.dataset.origin = item.followupOrigin === "agentChat" ? "agentChat" : "";
  state.question.textContent = item.followupQuestion;
  state.fields.innerHTML = renderFollowupFields(state.panel.dataset.inputType);
  state.submit.classList.toggle("is-hidden", state.panel.dataset.inputType === "yesno");
  state.panel.classList.remove("is-hidden");
  revealPanelIfNeeded(state.panel);
}

function hideFollowupPanel(target) {
  const state = getFollowupUi(target);
  state.panel.classList.add("is-hidden");
  state.panel.dataset.itemId = "";
  state.panel.dataset.inputType = "";
  state.panel.dataset.origin = "";
  clearFollowupInputs(state);
}

function completeFollowupUiAfterSuccess(target, state) {
  const shouldCloseAgentCard = target === "home" && state.panel.dataset.origin === "agentChat";
  hideFollowupPanel(target);
  if (shouldCloseAgentCard) hideHomeAgentCard();
}

function setFollowupSubmitting(target, isSubmittingAnswer) {
  const state = getFollowupUi(target);
  state.submit.disabled = isSubmittingAnswer;
  state.later.disabled = isSubmittingAnswer;
  state.fields.querySelectorAll("button").forEach((button) => {
    button.disabled = isSubmittingAnswer;
  });
  state.submit.textContent = isSubmittingAnswer ? "更新中..." : "回答する";
}

function getFollowupUi(target) {
  if (target === "detail") {
    return {
      panel: detailFollowup,
      question: detailFollowupQuestion,
      fields: detailFollowupFields,
      submit: detailFollowupSubmit,
      later: detailFollowupLater,
    };
  }

  return {
    panel: homeFollowup,
    question: homeFollowupQuestion,
    fields: homeFollowupFields,
    submit: homeFollowupSubmit,
    later: homeFollowupLater,
  };
}

function renderFollowupFields(inputType) {
  if (inputType === "yesno") {
    return `
      <div class="followup-yesno">
        <button type="button" data-followup-answer="はい">はい</button>
        <button class="secondary-button" type="button" data-followup-answer="いいえ">いいえ</button>
      </div>
    `;
  }

  const fields = [];

  if (inputType === "date" || inputType === "datetime") {
    fields.push(`
      <label class="followup-field">
        <span>日付を選ぶ</span>
        <input class="followup-date-input" type="date" data-followup-date>
      </label>
    `);
  }

  if (inputType === "time" || inputType === "datetime") {
    fields.push(`
      <label class="followup-field">
        <span>時刻を選ぶ</span>
        <input class="followup-time-input" type="time" data-followup-time>
      </label>
    `);
  }

  fields.push(`
    <label class="followup-field">
      <span>${inputType === "text" ? "回答" : "または自由入力"}</span>
      <input class="followup-answer-input" type="text" placeholder="明日、来週月曜、夕方など" data-followup-answer-text>
    </label>
  `);

  return fields.join("");
}

function buildFollowupPayload(state) {
  const id = state.panel.dataset.itemId;
  const inputType = state.panel.dataset.inputType || "text";
  const answerDate = state.fields.querySelector("[data-followup-date]")?.value || "";
  const answerTime = state.fields.querySelector("[data-followup-time]")?.value || "";
  const answer = state.fields.querySelector("[data-followup-answer-text]")?.value.trim() || "";

  if (!id || (!answerDate && !answerTime && !answer)) {
    return null;
  }

  const payload = {
    id,
    answer,
    followupInputType: inputType,
  };

  if (answerDate) {
    payload.answerDate = answerDate;
  }

  if (answerTime) {
    payload.answerTime = answerTime;
  }

  return payload;
}

function handleFollowupPanelClick(event, target) {
  const button = event.target.closest("[data-followup-answer]");
  if (!button) {
    return;
  }

  const state = getFollowupUi(target);
  const id = state.panel.dataset.itemId;
  if (!id) {
    return;
  }

  submitFollowupDirectAnswer(target, button.dataset.followupAnswer);
}

async function submitFollowupDirectAnswer(target, answer) {
  const state = getFollowupUi(target);
  const id = state.panel.dataset.itemId;
  if (!id || !answer) {
    return;
  }

  setFollowupSubmitting(target, true);
  try {
    const result = await answerFollowup({
      id,
      answer,
      followupInputType: "yesno",
    });
    completeFollowupUiAfterSuccess(target, state);
    updateLocalItem(result.item);
    if (activeView === "inbox") {
      await loadInbox({ quiet: true });
    }
    await loadNotificationCandidates({ force: true });
    showTemporaryParuruMessage("よし、これで分かった。", "success", "success");
  } catch (error) {
    setParuruState("error", { showStatus: true });
    showMessage(PARURU_MESSAGES.action.followupError, "error");
  } finally {
    setFollowupSubmitting(target, false);
  }
}

function renderCalendarSyncPanel(target, item) {
  const state = getCalendarSyncUi(target);
  if (!shouldShowCalendarCandidate(item)) {
    hideCalendarSyncPanel(target);
    return;
  }

  const mode = getCalendarSyncMode(item);
  const requiredCapability = mode === "update" ? "calendar.family.edit_own" : "calendar.family.create";
  if (!hasMembershipCapability_(requiredCapability)) {
    hideCalendarSyncPanel(target);
    return;
  }
  const defaults = buildCalendarDefaults(item);
  if (target === "home") {
    setParuruSpeech("calendarPrompt");
  }
  state.panel.dataset.itemId = item.id;
  state.panel.dataset.mode = mode;
  state.panel.querySelector(".calendar-sync-label").textContent = getCalendarSyncLabel(item, mode);
  state.fields.innerHTML = renderCalendarSyncFields(defaults);
  state.submit.disabled = false;
  state.later.disabled = false;
  state.submit.textContent = mode === "update" ? "カレンダーを更新" : "登録する";
  state.panel.classList.remove("is-hidden");
  revealPanelIfNeeded(state.panel);
}

function hideCalendarSyncPanel(target) {
  const state = getCalendarSyncUi(target);
  state.panel.classList.add("is-hidden");
  state.panel.dataset.itemId = "";
  state.panel.dataset.mode = "";
  state.fields.innerHTML = "";
}

function getCalendarSyncUi(target) {
  if (target === "detail") {
    return {
      panel: detailCalendarSync,
      fields: detailCalendarSyncFields,
      submit: detailCalendarSubmit,
      later: detailCalendarLater,
    };
  }

  return {
    panel: homeCalendarSync,
    fields: homeCalendarSyncFields,
    submit: homeCalendarSubmit,
    later: homeCalendarLater,
  };
}

function renderCalendarSyncFields(defaults) {
  return `
    <label class="calendar-sync-field">
      <span>タイトル</span>
      <input type="text" data-calendar-title value="${escapeHtml(defaults.calendarTitle)}">
    </label>
    <label class="calendar-sync-field">
      <span>日付</span>
      <input type="date" data-calendar-start-date value="${escapeHtml(defaults.startDate)}">
    </label>
    <label class="calendar-sync-field">
      <span>開始時刻</span>
      <input type="time" data-calendar-start-time value="${escapeHtml(defaults.startTime)}">
    </label>
    <label class="calendar-sync-field">
      <span>終了日</span>
      <input type="date" data-calendar-end-date value="${escapeHtml(defaults.endDate)}">
    </label>
    <label class="calendar-sync-field">
      <span>終了時刻</span>
      <input type="time" data-calendar-end-time value="${escapeHtml(defaults.endTime)}">
    </label>
    <label class="calendar-sync-check">
      <input type="checkbox" data-calendar-all-day ${defaults.allDay ? "checked" : ""}>
      <span>終日予定</span>
    </label>
    <label class="calendar-sync-field">
      <span>登録先</span>
      <select data-calendar-target>
        <option value="family" ${defaults.calendarTarget === "family" ? "selected" : ""}>ファミリー</option>
        <option value="personal" ${defaults.calendarTarget === "personal" ? "selected" : ""}>個人</option>
        <option value="shared" ${defaults.calendarTarget === "shared" ? "selected" : ""}>共有</option>
      </select>
    </label>
  `;
}

async function submitCalendarSync(target) {
  if (isCalendarSyncing) {
    return;
  }

  const state = getCalendarSyncUi(target);
  const payload = buildCalendarSyncPayload(state);
  if (!payload) {
    showMessage(PARURU_MESSAGES.action.calendarInputInvalid, "error");
    return;
  }

  setCalendarSubmitting(target, true);
  try {
    const mode = state.panel.dataset.mode;
    const result = mode === "update"
      ? await updateCalendar(payload)
      : await syncCalendar(payload);
    const successCheck = getCalendarSuccessCheck(result, mode);
    debugLog("[Paruru] calendar success check", successCheck);
    if (!successCheck.ok) {
      throw new Error("Calendar sync response did not confirm synced event");
    }

    updateLocalItem(result.item);
    hideCalendarSyncPanel(target);
    if (target === "detail" && result.item) {
      renderDetailCalendarStatus(result.item);
      renderCalendarSyncPanel("detail", result.item);
    }
    if (activeView === "inbox") {
      await loadInbox({ quiet: true });
    }
    await loadNotificationCandidates({ force: true });
    const successLine = mode === "update"
      ? PARURU_MESSAGES.action.calendarUpdateSuccess
      : PARURU_MESSAGES.action.calendarCreateSuccess;
    showTemporaryParuruMessage(mode === "update" ? PARURU_MESSAGES.action.calendarUpdateSuccess : PARURU_MESSAGES.speech.calendarSynced, "success", "success");
    showMessage(successLine, "success");
  } catch (error) {
    debugLog("[Paruru] calendar sync failed", error?.message || error);
    showMessage(PARURU_MESSAGES.action.calendarError, "error");
    setParuruState("error");
  } finally {
    setCalendarSubmitting(target, false);
  }
}

function buildCalendarSyncPayload(state) {
  const profile = getCurrentProfile();
  const id = state.panel.dataset.itemId;
  const calendarTitle = state.fields.querySelector("[data-calendar-title]")?.value.trim() || "";
  const startDate = state.fields.querySelector("[data-calendar-start-date]")?.value || "";
  const startTime = state.fields.querySelector("[data-calendar-start-time]")?.value || "";
  const endDate = state.fields.querySelector("[data-calendar-end-date]")?.value || startDate;
  const endTime = state.fields.querySelector("[data-calendar-end-time]")?.value || "";
  const allDay = Boolean(state.fields.querySelector("[data-calendar-all-day]")?.checked);
  const calendarTarget = state.fields.querySelector("[data-calendar-target]")?.value || profile.defaultCalendar;

  if (!id || !calendarTitle || !startDate) {
    return null;
  }

  if (!allDay && (!startTime || !endDate || !endTime)) {
    return null;
  }

  if (!allDay && compareDateTimeValues(startDate, startTime, endDate, endTime) >= 0) {
    return null;
  }

  if (allDay && compareDateOnlyValues(startDate, endDate || startDate) > 0) {
    return null;
  }

  return {
    id,
    calendarTarget,
    calendarTitle,
    startDate,
    startTime: allDay ? "" : startTime,
    endDate: endDate || startDate,
    endTime: allDay ? "" : endTime,
    allDay,
  };
}

function getCalendarSuccessCheck(result, mode) {
  const item = result?.item;
  const conditions = {
    ok: false,
    responseSuccess: result?.success === true,
    hasItem: Boolean(item),
    synced: normalizeCalendarSyncStatus(item?.calendarSyncStatus) === "synced",
    hasEventId: Boolean(String(item?.calendarEventId || "").trim()),
    completed: mode !== "create" || String(item?.status || "").trim().toLowerCase() === "completed",
  };
  conditions.ok = conditions.responseSuccess &&
    conditions.hasItem &&
    conditions.synced &&
    conditions.hasEventId &&
    conditions.completed;
  return conditions;
}

function sanitizeCalendarPayloadForLog(payload) {
  return {
    id: payload?.id || "",
    calendarTarget: payload?.calendarTarget || "",
    calendarTitle: payload?.calendarTitle || "",
    startDate: payload?.startDate || "",
    startTime: payload?.startTime || "",
    endDate: payload?.endDate || "",
    endTime: payload?.endTime || "",
    allDay: Boolean(payload?.allDay),
    userId: payload?.userId || "",
    hasDeviceId: Boolean(payload?.deviceId),
  };
}

function sanitizeApiResponseForLog(result) {
  if (!result || typeof result !== "object") {
    return result;
  }

  return {
    success: result.success,
    status: result.status,
    message: result.message,
    item: result.item ? {
      id: result.item.id,
      status: result.item.status,
      type: result.item.type,
      calendarSyncStatus: result.item.calendarSyncStatus,
      hasCalendarEventId: Boolean(String(result.item.calendarEventId || "").trim()),
      calendarName: result.item.calendarName,
      calendarSyncedAt: result.item.calendarSyncedAt,
    } : null,
  };
}

function compareDateOnlyValues(leftDate, rightDate) {
  const left = parseYmd(leftDate);
  const right = parseYmd(rightDate);
  if (!left || !right) {
    return 0;
  }

  return getDateOnlyEpochDay(left) - getDateOnlyEpochDay(right);
}

function compareDateTimeValues(startDate, startTime, endDate, endTime) {
  return parseLocalDateTimeValue(startDate, startTime) - parseLocalDateTimeValue(endDate, endTime);
}

function setCalendarSubmitting(target, submitting) {
  isCalendarSyncing = submitting;
  const state = getCalendarSyncUi(target);
  state.submit.disabled = submitting;
  state.later.disabled = submitting;
  const mode = state.panel.dataset.mode;
  state.submit.textContent = submitting
    ? "送信中..."
    : mode === "update" ? "カレンダーを更新" : "登録する";
}

function shouldShowCalendarCandidate(item) {
  if (!item || normalizeType(item.type) !== "event") {
    return false;
  }

  if (!item.eventStart) {
    return false;
  }

  const status = normalizeCalendarSyncStatus(item.calendarSyncStatus);
  if (status === "update_required" && item.calendarEventId) {
    return true;
  }

  if (status === "failed" && item.calendarEventId) {
    return true;
  }

  return !item.calendarEventId && status !== "synced";
}

function getCalendarSyncMode(item) {
  const status = normalizeCalendarSyncStatus(item.calendarSyncStatus);
  return (status === "update_required" || status === "failed") && item.calendarEventId
    ? "update"
    : "create";
}

function getCalendarSyncLabel(item, mode) {
  if (mode !== "update") {
    return "カレンダーに登録しますか？";
  }

  if (normalizeCalendarSyncStatus(item.calendarSyncStatus) === "failed") {
    return "カレンダー連携でエラーが出ています";
  }

  return "カレンダーの予定と内容が変わっています";
}

function buildCalendarDefaults(item) {
  const profile = getCurrentProfile();
  const startDate = item.eventStart || "";
  const startTime = normalizeTimeInputValue(item.eventStartTime);
  const hasStartTime = Boolean(startTime);
  const allDay = !hasStartTime;
  const fallbackEnd = hasStartTime ? addMinutesToDateTime(startDate, startTime, 60) : { date: startDate, time: "" };
  const endDate = item.eventEnd || fallbackEnd.date || startDate;
  const endTime = normalizeTimeInputValue(item.eventEndTime) || fallbackEnd.time;
  return {
    calendarTitle: buildCalendarTitle(item.calendarTitle || item.title || item.memo?.slice(0, 20) || "予定", profile.calendarSuffix),
    startDate,
    startTime,
    endDate,
    endTime: allDay ? "" : endTime,
    allDay,
    calendarTarget: profile.defaultCalendar || "family",
  };
}

function buildCalendarTitle(title, suffix) {
  const baseTitle = String(title || "").trim();
  const normalizedSuffix = String(suffix || "").trim();
  if (!baseTitle || !normalizedSuffix || baseTitle.endsWith(normalizedSuffix)) {
    return baseTitle;
  }

  return `${baseTitle}${normalizedSuffix}`;
}

function hasCalendarRelevantChanges(beforeItem, afterItem) {
  if (!beforeItem?.calendarEventId) {
    return false;
  }

  const status = normalizeCalendarSyncStatus(beforeItem.calendarSyncStatus);
  if (status !== "synced" && status !== "update_required") {
    return false;
  }

  const fields = ["title", "eventStart", "eventStartTime", "eventEnd", "eventEndTime", "userId", "calendarSuffix"];
  return fields.some((field) => normalizeCalendarComparableValue(field, beforeItem[field]) !== normalizeCalendarComparableValue(field, afterItem[field])) ||
    buildCalendarTitle(beforeItem.title || beforeItem.memo || "", beforeItem.calendarSuffix || getCurrentProfile().calendarSuffix) !==
      buildCalendarTitle(afterItem.title || afterItem.memo || "", afterItem.calendarSuffix || getCurrentProfile().calendarSuffix);
}

function normalizeCalendarComparableValue(field, value) {
  if (field === "eventStartTime" || field === "eventEndTime") {
    return normalizeTimeInputValue(value);
  }

  return String(value || "").trim();
}

function normalizeTimeInputValue(value) {
  const text = normalizeAsciiDigits(String(value || "").trim())
    .replace(/[：]/g, ":")
    .replace(/\s+/g, " ");
  if (!text) {
    return "";
  }

  const isoMatch = text.match(/(?:T| )(\d{1,2}):(\d{2})/);
  if (isoMatch) {
    return normalizeHourMinute(isoMatch[1], isoMatch[2], /pm/i.test(text), /am/i.test(text));
  }

  const colonMatch = text.match(/^(\d{1,2}):(\d{2})(?:\s*([AP]M))?$/i);
  if (colonMatch) {
    return normalizeHourMinute(colonMatch[1], colonMatch[2], /^pm$/i.test(colonMatch[3] || ""), /^am$/i.test(colonMatch[3] || ""));
  }

  const jpMatch = text.match(/^(?:午(前|後)\s*)?(\d{1,2})\s*(?:時|じ)\s*(\d{1,2})?\s*(?:分)?/);
  if (jpMatch) {
    return normalizeHourMinute(jpMatch[2], jpMatch[3] || "00", jpMatch[1] === "後", jpMatch[1] === "前");
  }

  const digitsMatch = text.match(/^(\d{3,4})$/);
  if (digitsMatch) {
    const digits = digitsMatch[1].padStart(4, "0");
    return normalizeHourMinute(digits.slice(0, 2), digits.slice(2, 4), false, false);
  }

  return "";
}

function normalizeAsciiDigits(value) {
  return String(value || "").replace(/[０-９]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)
  );
}

function normalizeHourMinute(hourValue, minuteValue, isPm, isAm) {
  let hour = Number(hourValue);
  const minute = Number(minuteValue);
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute < 0 || minute > 59) {
    return "";
  }
  if (isPm && hour >= 1 && hour <= 11) {
    hour += 12;
  }
  if (isAm && hour === 12) {
    hour = 0;
  }
  if (hour < 0 || hour > 23) {
    return "";
  }
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function addMinutesToDateTime(dateValue, timeValue, minutesToAdd) {
  const dateParts = parseYmd(dateValue);
  const timeMatch = String(timeValue || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!dateParts || !timeMatch) {
    return { date: dateValue || "", time: "" };
  }

  const date = new Date(dateParts.year, dateParts.month - 1, dateParts.day, Number(timeMatch[1]), Number(timeMatch[2]));
  date.setMinutes(date.getMinutes() + minutesToAdd);
  return {
    date: [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-"),
    time: [
      String(date.getHours()).padStart(2, "0"),
      String(date.getMinutes()).padStart(2, "0"),
    ].join(":"),
  };
}

function clearFollowupInputs(state) {
  state.fields.querySelectorAll("input").forEach((input) => {
    input.value = "";
  });
}

function focusFirstFollowupInput(state) {
  state.fields.querySelector("input, button")?.focus();
}

function normalizeFollowupInputType(value, question) {
  const allowedTypes = ["date", "datetime", "time", "text", "yesno"];
  if (allowedTypes.includes(value)) {
    return value;
  }

  return inferFollowupInputType(question);
}

function inferFollowupInputType(question) {
  const text = String(question || "");

  if (/何日の何時|いつ.*何時|日付.*時刻|訪問日.*何時|いつ通知/.test(text)) {
    return "datetime";
  }

  if (/何時|時刻|何時まで|何時から/.test(text)) {
    return "time";
  }

  if (/締切|いつまで|何日|予定日|いつ/.test(text)) {
    return "date";
  }

  if (/はい|いいえ|必要|実行する|通知する|する？|必要？/.test(text)) {
    return "yesno";
  }

  return "text";
}

function isFollowupNeeded(item) {
  return item?.needsFollowup === true || item?.needsFollowup === "true" || item?.needsFollowup === "TRUE";
}

function updateLocalItem(updatedItem) {
  if (!updatedItem?.id) {
    return;
  }

  inboxItems = inboxItems.map((item) => item.id === updatedItem.id ? { ...item, ...updatedItem } : item);
}

function getCurrentProfile() {
  if (!userProfile) {
    userProfile = loadUserProfile();
  }

  const context = activeMembershipContext;
  if (!context) return userProfile;
  return Object.assign({}, userProfile, {
    userId: context.memberUserId,
    displayName: context.displayName,
    role: context.role,
    calendarSuffix: context.calendarSuffix || "",
    defaultCalendar: "family",
  });
}

function getTomorrowScheduleStartTime(profile = getCurrentProfile()) {
  return normalizeClockTime(profile?.tomorrowScheduleStartTime) || DEFAULT_TOMORROW_SCHEDULE_START_TIME;
}

function normalizeClockTime(value) {
  const match = String(value || "").trim().match(/^(\d{2}):(\d{2})$/);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return "";
  return `${match[1]}:${match[2]}`;
}

function loadUserProfile() {
  const stored = readStoredProfile();
  const profile = {
    selectedCalendarMemberKeys: stored.selectedCalendarMemberKeys,
    includeUnknownCalendarEvents: stored.includeUnknownCalendarEvents,
    tomorrowScheduleStartTime: stored.tomorrowScheduleStartTime,
  };
  profile.selectedCalendarMemberKeys = normalizeCalendarMemberSelection(profile.selectedCalendarMemberKeys);
  profile.includeUnknownCalendarEvents = Boolean(profile.includeUnknownCalendarEvents);
  profile.tomorrowScheduleStartTime = getTomorrowScheduleStartTime(profile);
  localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  return profile;
}

function readStoredProfile() {
  try {
    return JSON.parse(localStorage.getItem(PROFILE_STORAGE_KEY) || "{}");
  } catch (error) {
    return {};
  }
}

function getOrCreateAgentChatSessionId() {
  const stored = String(localStorage.getItem(AGENT_CHAT_SESSION_STORAGE_KEY) || "").trim();
  if (isUuid(stored)) {
    return stored;
  }
  const sessionId = createUuid();
  localStorage.setItem(AGENT_CHAT_SESSION_STORAGE_KEY, sessionId);
  return sessionId;
}

function createUuid() {
  if (crypto.randomUUID) {
    return crypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  if (crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0"));
  return [
    hex.slice(0, 4).join(""),
    hex.slice(4, 6).join(""),
    hex.slice(6, 8).join(""),
    hex.slice(8, 10).join(""),
    hex.slice(10, 16).join(""),
  ].join("-");
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
}

function renderProfileForm() {
  const profile = getCurrentProfile();
  profileUserId.value = profile.userId || "";
  profileDisplayName.value = profile.displayName || "";
  if (profileRole) profileRole.value = profile.role || "";
  profileCalendarSuffix.value = profile.calendarSuffix || "";
  profileDefaultCalendar.value = "Family";
  if (profileTomorrowScheduleStartTime) {
    profileTomorrowScheduleStartTime.value = getTomorrowScheduleStartTime(profile);
  }
  renderCalendarMemberSelection(profile);
}

function saveUserProfileFromForm() {
  const profile = {
    selectedCalendarMemberKeys: readCalendarMemberSelectionFromForm(),
    includeUnknownCalendarEvents: Boolean(profileIncludeUnknownCalendarEvents?.checked),
    tomorrowScheduleStartTime: normalizeClockTime(profileTomorrowScheduleStartTime?.value) || DEFAULT_TOMORROW_SCHEDULE_START_TIME,
  };
  localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  return profile;
}

function isViewAllowed_(viewName) {
  const feature = viewName === "nurse-okan" ? "nurse" : viewName === "popio-health" ? "popio" : viewName;
  if (activeMembershipContext?.features?.[feature] === false) return false;
  if (viewName === "notifications") return isViewAllowed_("home");
  if (viewName === "location-history" || viewName === "member-access") return activeMembershipContext?.role === "admin" && isViewAllowed_("settings");
  if (viewName === "family-health" || viewName === "family-works") return isViewAllowed_("home")
    && ["admin", "guardian", "self_record"].includes(activeMembershipContext?.role);
  if (viewName === "family-schedules" || viewName === "shopping" || viewName === "match-videos") return isViewAllowed_("home")
    && (["admin", "guardian", "self_record"].includes(activeMembershipContext?.role)
      || (activeMembershipContext?.role === "" && activeMembershipContext.features?.[feature] === true));
  if (viewName === "kaz-os" && activeMembershipContext?.role !== "admin") return false;
  if (viewName === "ai-routines") return activeMembershipContext?.role === "admin" && isViewAllowed_("kaz-os");
  // Learner, administrator and granted viewers; the server decides again on every request.
  if (viewName === "daily-study") return isViewAllowed_("home") && (activeMembershipContext?.role === "admin"
    || (activeMembershipContext?.role === "self_record" && activeMembershipContext?.memberUserId === "second_son")
    || activeMembershipContext?.features?.["daily-study"] === true);
  // Child study data: the server additionally requires the canonical Home.
  if (viewName === "study-sapuri") return activeMembershipContext?.role === "admin" && isViewAllowed_("home");
  if (viewName === "study-reward") {
    const { role, memberUserId } = activeMembershipContext || {};
    return isViewAllowed_("home") && (role === "admin" || ["father", "mother"].includes(memberUserId)
      || (memberUserId === "youngest_daughter" && ["", "self_record"].includes(role)));
  }
  // Household finance: administrators, and people granted at least one page. The server decides per page.
  if (viewName === "finance") return isViewAllowed_("home")
    && Boolean(globalThis.PALURUFinance?.pagesFor(activeMembershipContext).length);
  if (viewName === "cashflow") return activeMembershipContext?.memberUserId !== "youngest_daughter" && isViewAllowed_("home");
  return appAuthenticationState === "active_member"
    && Array.isArray(activeMembershipContext?.allowedViews)
    && activeMembershipContext.allowedViews.includes(String(viewName || ""));
}

function getViewNavigationItems_() {
  return document.querySelectorAll("[data-target-view], [data-visibility-view]");
}

function setCurrentNavigation_(navigationId) {
  getViewNavigationItems_().forEach((item) => {
    const isBottomTab = item.classList?.contains("nav-item");
    const selected = item.dataset.navigationId
      ? item.dataset.navigationId === navigationId
      : isBottomTab && item.dataset.targetView === activeView;
    if (selected) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });
}

function normalizeAllowedView_(viewName) {
  // The administrator page already contains the reward view, so pins and #study-reward land there.
  if (viewName === "study-reward" && isViewAllowed_("study-reward") && isViewAllowed_("study-sapuri")) return "study-sapuri";
  return isViewAllowed_(viewName) ? viewName : isViewAllowed_("home") ? "home" : "";
}

function applyAllowedViews_() {
  getViewNavigationItems_().forEach((item) => {
    const allowed = isViewAllowed_(item.dataset.visibilityView || item.dataset.targetView)
      && activeMembershipContext?.features?.[item.dataset.navigationId] !== false
      && (!item.dataset.requiredCapability || hasMembershipCapability_(item.dataset.requiredCapability))
      && (!item.dataset.requiredRole || item.dataset.requiredRole === activeMembershipContext?.role);
    item.hidden = !allowed;
    item.setAttribute("aria-hidden", String(!allowed));
  });
  document.querySelectorAll("#drawerFeatureMenu .drawer-menu-section").forEach((section) => {
    const hasVisibleItem = Array.from(section.querySelectorAll(".drawer-menu-item")).some((item) => !item.hidden);
    section.hidden = !hasVisibleItem;
    const heading = section.previousElementSibling;
    if (heading?.classList.contains("drawer-menu-section-title")) heading.hidden = !hasVisibleItem;
  });
  views.forEach((view) => { view.hidden = !isViewAllowed_(view.dataset.view); });
  globalThis.PALURUHomePins?.syncVisibility();
}

async function callAuthenticatedKazOsProjects_() {
  if (!isViewAllowed_("kaz-os") || activeMembershipContext?.role !== "admin") throw createHomeControlError("FORBIDDEN");
  if (selectedKazOsReadTransport_("projects") === "DIRECT_V2") {
    return callDirectKazOsRead_("projects");
  }
  return callHomeControlReadOnlyApi_(buildMemoCredentialPayload("kazOs.projects.get"));
}

async function callAuthenticatedKazOsWork_() {
  if (!isViewAllowed_("kaz-os") || activeMembershipContext?.role !== "admin") throw createHomeControlError("FORBIDDEN");
  if (selectedKazOsReadTransport_("work") === "DIRECT_V2") {
    return callDirectKazOsRead_("work");
  }
  return callHomeControlReadOnlyApi_(buildMemoCredentialPayload("kazOs.work.get"));
}

async function callAuthenticatedKazOsCapa_() {
  if (!isViewAllowed_("kaz-os") || activeMembershipContext?.role !== "admin") throw createHomeControlError("FORBIDDEN");
  return callHomeControlReadOnlyApi_(buildMemoCredentialPayload("kazOs.capa.get"));
}

function selectedKazOsReadTransport_(kind) {
  const config = globalThis.PALURU_READ_TRANSPORT_V2_CONFIG;
  if (config?.mode !== "DIRECT_V2") return "GAS";
  const adapter = globalThis.PALURUReadTransportV2;
  if (!adapter || typeof adapter.selectMode !== "function") {
    throw createHomeControlError("DIRECT_READ_UNAVAILABLE");
  }
  return adapter.selectMode(config, {
    role: activeMembershipContext?.role,
    capabilities: Array.isArray(activeMembershipContext?.capabilities)
      ? activeMembershipContext.capabilities : [],
  }, kind);
}

async function callDirectKazOsRead_(kind, requestId) {
  const adapter = globalThis.PALURUReadTransportV2;
  if (!adapter || typeof adapter.create !== "function" || !firebaseAuthService) {
    throw createHomeControlError("DIRECT_READ_UNAVAILABLE");
  }
  const client = adapter.create({
    config: globalThis.PALURU_READ_TRANSPORT_V2_CONFIG,
    fetchImpl: globalThis.fetch.bind(globalThis),
    getAuthEnvelope: forceRefresh => firebaseAuthService.getAuthEnvelope(forceRefresh),
    diagnostics: transportDiagnostics_(),
    timeoutMs: KAZ_OS_READ_TIMEOUT_MS,
    retryDelayMs: KAZ_OS_READ_RETRY_DELAY_MS,
  });
  if (kind === "projects") return client.projects();
  if (kind === "work") return client.work();
  if (kind === "today") return client.today();
  if (kind === "inbox") return client.inbox(requestId ? { requestId } : undefined);
  if (kind === "dashboardV3") return client.dashboardV3();
  if (kind === "inboxV3") return client.inboxV3();
  if (kind === "developmentMetrics") return client.developmentMetrics();
  if (kind === "context") return client.context();
  if (kind === "aiEngine") return client.aiEngine();
  if (kind === "overview") return client.overview();
  if (kind === "routines") return client.routines();
  if (kind === 'autonomousWork') return client.autonomousWork();
  throw createHomeControlError("DIRECT_READ_ROUTE_INVALID");
}

async function callAuthenticatedShopping_(operation, requestId) {
  if (!isViewAllowed_("shopping") || !firebaseAuthService) throw createHomeControlError("FORBIDDEN");
  const auth = await firebaseAuthService.getAuthEnvelope(false);
  if (!auth?.idToken || !isViewAllowed_("shopping")) throw createHomeControlError("FORBIDDEN");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18000);
  try {
    const response = await fetch(globalThis.PALURU_READ_TRANSPORT_V2_CONFIG.v3BaseUrl + "/v2/family/shopping", {
      method: "POST", cache: "no-store", redirect: "error", signal: controller.signal,
      headers: { Authorization: "Bearer " + auth.idToken, "Content-Type": "application/json", "X-Paluru-Request-Id": crypto.randomUUID() },
      body: JSON.stringify({ operation, ...(requestId ? { request_id: requestId } : {}) }),
    });
    const body = await response.json();
    if (!response.ok) {
      if (body?.error?.code === "FORBIDDEN") void refreshMembershipFeatures_?.("forbidden");
      throw createHomeControlError(body?.error?.code || "SHOPPING_UNAVAILABLE");
    }
    return body;
  } finally { clearTimeout(timer); }
}

// Same authenticated POST/no-store boundary as the existing Home reads.
// The server must authorize the collection and reauthorize each opaque video id.
function requireMatchVideoAccess_() {
  if (appAuthenticationState !== "active_member") throw createHomeControlError("UNAUTHENTICATED");
  if (!isViewAllowed_("match-videos")) throw createHomeControlError("FORBIDDEN");
}
function matchVideoFilterMaps_(filters, total) {
  const invalid = () => { throw createHomeControlError("MATCH_VIDEOS_INVALID_RESPONSE"); };
  if (!filters || !Array.isArray(filters.tournaments) || !Array.isArray(filters.matches)
      || filters.tournaments.length > 1000 || filters.matches.length > 1000) invalid();
  const tournaments = new Map(), matches = new Map();
  for (const [rows, map, match] of [[filters.tournaments,tournaments,false],[filters.matches,matches,true]]) {
    let sum = 0;
    for (const row of rows) {
      if (typeof row?.id !== "string" || !row.id || typeof row.label !== "string"
          || !row.label || row.label.length > 200 || !Number.isInteger(row.count) || row.count < 1 || row.count > total) invalid();
      const key = match ? JSON.stringify([row.tournamentId ?? null,row.id]) : row.id;
      if (map.has(key)) invalid();
      map.set(key, row); sum += row.count;
    }
    const missing = match ? filters.unassignedMatchCount : filters.unclassifiedTournamentCount;
    if (!Number.isInteger(missing) || missing < 0 || sum + missing !== total) invalid();
  }
  return {tournaments,matches};
}
let matchVideoReadGeneration_ = 0;
function recordMatchVideoReadDiagnostic_(metrics, error) {
  if (metrics.generation !== matchVideoReadGeneration_) return;
  if (typeof document === "undefined") return;
  const view = document.querySelector('[data-view="match-videos"] .mv');
  if (!view || view.dataset.state === "closed") return;
  const code = String(error?.code || "");
  const allowed = new Set(["UNAUTHENTICATED","FORBIDDEN","AUTHENTICATION_REQUIRED","MATCH_VIDEOS_TIMEOUT",
    "MATCH_VIDEOS_INCOMPLETE","MATCH_VIDEOS_INVALID_RESPONSE","REVISION_CONFLICT","SERVICE_UNAVAILABLE","HOME_CONTROL_UNAVAILABLE"]);
  if (error) metrics.failureCode = allowed.has(code) ? code : "READ_FAILED";
  view.dataset.readStage = metrics.stage;
  view.dataset.readMs = String(Math.max(0, Date.now() - metrics.startedAt));
  view.dataset.readRequests = String(metrics.httpRequests);
  view.dataset.readAttempts = String(metrics.attempts);
  view.dataset.readCompleted = String(metrics.completed);
  view.dataset.readError = metrics.failureCode || "";
  view.dataset.readPages = JSON.stringify(metrics.pages.slice(-50));
}

function projectMatchVideoCatalog_(items, filters, total, direct) {
  const invalid = () => { throw createHomeControlError("MATCH_VIDEOS_INVALID_RESPONSE"); };
  if (!Array.isArray(items) || items.length !== total) invalid();
  const maps = matchVideoFilterMaps_(filters, total), ids = new Set();
  const tournamentCounts = new Map(), matchCounts = new Map();
  let noTournament = 0, noMatch = 0;
  const result = items.map(item => {
    if (typeof item?.id !== "string" || !item.id || ids.has(item.id)) invalid();
    const tournamentId = item.tournamentId ?? null, matchId = item.matchId ?? null;
    const matchKey = JSON.stringify([tournamentId,matchId]);
    const tournament = tournamentId === null ? null : maps.tournaments.get(tournamentId);
    const match = matchId === null ? null : maps.matches.get(matchKey);
    const classification = matchId !== null ? 'match_identified' : tournamentId !== null ? 'tournament_only' : 'unclassified';
    if (item.classificationStatus !== classification
        || tournamentId !== null && (!tournament || item.tournamentLabel !== tournament.label)
        || matchId !== null && (!match || item.matchLabel !== match.label)
        || tournamentId === null && item.tournamentLabel !== null
        || matchId === null && item.matchLabel !== null) invalid();
    ids.add(item.id);
    if (tournament) tournamentCounts.set(tournamentId,(tournamentCounts.get(tournamentId)||0)+1); else noTournament++;
    if (match) matchCounts.set(matchKey,(matchCounts.get(matchKey)||0)+1); else noMatch++;
    const row = {id:item.id,tournamentId,tournamentLabel:tournament?.label ?? null,
      matchId,matchLabel:match?.label ?? null,matchDate:item.playedOn || null,
      postedAt:item.publishedOn || null,partLabel:item.title ?? null,classificationStatus:classification};
    if (direct) {
      const token = typeof item.watchUrl === "string" && /^https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})$/.exec(item.watchUrl);
      if (!token || item.thumbnailUrl !== "https://i.ytimg.com/vi/" + token[1] + "/mqdefault.jpg") invalid();
      row.watchUrl = item.watchUrl; row.thumbnailUrl = item.thumbnailUrl;
      // Optional confirmed opponent reading from the private Sheet; anything else is dropped.
      if (typeof item.opponentReading === "string" && /^[ぁ-ゖー]{1,40}$/.test(item.opponentReading)) row.opponentReading = item.opponentReading;
    }
    return row;
  });
  if (noTournament !== filters.unclassifiedTournamentCount || noMatch !== filters.unassignedMatchCount
      || [...maps.tournaments].some(([key,row])=>tournamentCounts.get(key)!==row.count)
      || [...maps.matches].some(([key,row])=>matchCounts.get(key)!==row.count)) invalid();
  return result;
}

async function callAuthenticatedMatchVideos_() {
  requireMatchVideoAccess_();
  const metrics = {generation:++matchVideoReadGeneration_,startedAt:Date.now(),httpRequests:0,attempts:0,completed:0,pages:[],stage:"FIRST_PAGE"};
  recordMatchVideoReadDiagnostic_(metrics);
  let first, failure = null;
  const readPage = async offset => {
    if (Date.now()-metrics.startedAt > 90000) throw createHomeControlError("MATCH_VIDEOS_TIMEOUT");
    const at=Date.now(),request={action:"listHandballMatchVideos",offset,limit:20};
    if(first)request.catalogRevision=first.catalogRevision;
    metrics.attempts++;
    try {
      const data=await callMatchVideoRead_(request,{timeoutMs:Math.max(1,Math.min(30000,90000-(Date.now()-metrics.startedAt))),
        onRequestStart:()=>{metrics.httpRequests++;recordMatchVideoReadDiagnostic_(metrics);}});
      if(!Array.isArray(data?.items)||data.items.length>20||!Number.isInteger(data.total)||data.total<0||data.total>1000
          ||data.offset!==offset||data.limit!==20||typeof data.hasMore!=="boolean"||!/^hc_[a-f0-9]{32}$/.test(data.catalogRevision||"")
          ||data.items.length!==Math.min(20,Math.max(0,data.total-offset))||data.hasMore!==(offset+data.items.length<data.total))
        throw createHomeControlError("MATCH_VIDEOS_INVALID_RESPONSE");
      if(first&&(data.total!==first.total||data.catalogRevision!==first.catalogRevision))throw createHomeControlError("REVISION_CONFLICT");
      if(first&&JSON.stringify(data.filters)!==JSON.stringify(first.filters))throw createHomeControlError("MATCH_VIDEOS_INVALID_RESPONSE");
      matchVideoFilterMaps_(data.filters,data.total);
      metrics.completed++;metrics.pages.push({offset,elapsedMs:Date.now()-at,outcome:"success"});
      recordMatchVideoReadDiagnostic_(metrics);return data;
    }catch(error){metrics.pages.push({offset,elapsedMs:Date.now()-at,outcome:"failed"});throw error;}
  };
  try {
    first=await readPage(0);
    if(first.linkCatalog!==undefined){
      const compact=first.linkCatalog;
      if(compact?.format!=="family-links-1"||compact.total!==first.total||compact.catalogRevision!==first.catalogRevision)
        throw createHomeControlError("MATCH_VIDEOS_INVALID_RESPONSE");
      const items=projectMatchVideoCatalog_(compact.items,first.filters,first.total,true);
      metrics.stage="COMPACT_COMPLETE";
      return {items,diagnostics:{protocol:"family-links-1",requestCount:metrics.httpRequests}};
    }
    metrics.stage="LEGACY_PAGES";recordMatchVideoReadDiagnostic_(metrics);
    const offsets=[];for(let offset=20;offset<first.total;offset+=20)offsets.push(offset);
    const pages=[first];let cursor=0, stopped=false;
    // Compatibility while v206 remains live: bounded two-request concurrency,
    // no retry, unchanged revision/completeness validation and no partial success.
    await Promise.all(Array.from({length:Math.min(2,offsets.length)},async()=>{
      while(!stopped&&cursor<offsets.length){
        const offset=offsets[cursor++];
        try{pages.push(await readPage(offset));}catch(error){stopped=true;throw error;}
      }
    }));
    pages.sort((a,b)=>a.offset-b.offset);
    const items=projectMatchVideoCatalog_(pages.flatMap(p=>p.items),first.filters,first.total,false);
    metrics.stage="LEGACY_COMPLETE";
    return {items,diagnostics:{protocol:"legacy-pages",requestCount:metrics.httpRequests}};
  }catch(error){failure=error;metrics.stage="FAILED";throw error;}
  finally{recordMatchVideoReadDiagnostic_(metrics,failure);}
}

async function callAuthenticatedMatchVideoLink_(id) {
  requireMatchVideoAccess_();
  if (typeof id !== "string" || !id.trim() || id.length > 256 || /[\x00-\x1f]/.test(id)) throw createHomeControlError("MATCH_VIDEO_INVALID_ID");
  const data = await callMatchVideoRead_({action:"getHandballMatchVideoLink", id});
  if (data?.id !== id || typeof data.url !== "string"
      || !/^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/.test(data.url))
    throw createHomeControlError("MATCH_VIDEOS_INVALID_RESPONSE");
  return {watchUrl:data.url};
}

async function callAuthenticatedMatchVideoThumbnail_(id) {
  requireMatchVideoAccess_();
  if (typeof id !== "string" || !id.trim() || id.length > 256 || /[\x00-\x1f]/.test(id)) throw createHomeControlError("MATCH_VIDEO_INVALID_ID");
  const data = await callMatchVideoRead_({action:"getHandballMatchVideoThumbnail", id});
  return globalThis.PaluruMatchVideoMedia.decode(data,id);
}

async function callMatchVideoRead_(payload, options = {}) {
  requireMatchVideoAccess_();
  const controller = new AbortController();
  const timeoutMs=Math.min(30000,Math.max(1,options.timeoutMs||30000));
  let onAbort;
  const deadline=new Promise((_,reject)=>{onAbort=()=>reject(createHomeControlError("MATCH_VIDEOS_TIMEOUT"));controller.signal.addEventListener("abort",onAbort,{once:true});});
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try { return await Promise.race([callHomeControlApi(payload, {signal:controller.signal,onRequestStart:options.onRequestStart}),deadline]); }
  catch(error){if(controller.signal.aborted)throw createHomeControlError("MATCH_VIDEOS_TIMEOUT");throw error;}
  finally { clearTimeout(timer);controller.signal.removeEventListener("abort",onAbort); }
}

// One authenticated Mini POST; no client spreadsheet, member or Home fields.
async function callAuthenticatedStudySapuri_() {
  if (appAuthenticationState !== "active_member") throw createHomeControlError("UNAUTHENTICATED");
  if (!isViewAllowed_("study-sapuri")) throw createHomeControlError("FORBIDDEN");
  const membership = activeMembershipContext;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const data = await callHomeControlApi({ action: "studySapuriLearning.get" }, { signal: controller.signal });
    if (appAuthenticationState !== "active_member" || activeMembershipContext !== membership) throw createHomeControlError("UNAUTHENTICATED");
    return data;
  } catch (error) {
    if (controller.signal.aborted) throw createHomeControlError("STUDY_SAPURI_TIMEOUT");
    throw error;
  } finally { clearTimeout(timer); }
}

async function callAuthenticatedStudyReward_(action, payload, signal) {
  if (!isViewAllowed_("study-reward")) throw createHomeControlError("FORBIDDEN");
  const fields = { get: null, tap: null, request: null, confirmTap: "date", cancelTap: "date", pay: "request", addChallenge: "unit" };
  if (!Object.prototype.hasOwnProperty.call(fields, action)) throw createHomeControlError("INVALID_INPUT");
  const body = { action: "studyReward." + action };
  if (fields[action]) body[fields[action]] = payload?.[fields[action]];
  const membership = activeMembershipContext;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 30000);
  try {
    const data = await callHomeControlApi(body, { signal: controller.signal });
    if (activeMembershipContext !== membership || !isViewAllowed_("study-reward")) throw createHomeControlError("UNAUTHENTICATED");
    return data;
  } catch (error) {
    if (controller.signal.aborted) throw createHomeControlError("STUDY_REWARD_TIMEOUT");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

// One authenticated Mini POST for the whole family; no client person, sheet or Home fields.
async function callAuthenticatedFamilyHealth_() {
  if (appAuthenticationState !== "active_member") throw createHomeControlError("UNAUTHENTICATED");
  if (!isViewAllowed_("family-health")) throw createHomeControlError("FORBIDDEN");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    return await callHomeControlApi({ action: "familyHealth.get" }, { signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) throw createHomeControlError("FAMILY_HEALTH_TIMEOUT");
    throw error;
  } finally { clearTimeout(timer); }
}

async function callAuthenticatedFamilyWorks_(payload, signal) {
  if (appAuthenticationState !== "active_member") throw createHomeControlError("UNAUTHENTICATED");
  if (!isViewAllowed_("family-works")) throw createHomeControlError("FORBIDDEN");
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 45000);
  try {
    return await callHomeControlApi(payload, { signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) throw createHomeControlError("FAMILY_WORKS_TIMEOUT");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

// One photo per POST. The server decides who may submit, whose paper it is and where it goes.
async function callAuthenticatedStudyPhoto_(payload, signal) {
  const { role, memberUserId } = activeMembershipContext || {};
  if (!isViewAllowed_("daily-study") || (role !== "admin" && !(role === "self_record" && memberUserId === "second_son"))) throw createHomeControlError("FORBIDDEN");
  const body = { action: "studyPhoto.submit", image: payload.image };
  if (payload.target !== undefined) body.target = payload.target;
  if (payload.test !== undefined) body.test = payload.test;
  const controller = new AbortController();
  const abort = () => controller.abort();
  // The deadline also covers the sign-in step, which cannot be aborted.
  const deadline = new Promise((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(createHomeControlError("STUDY_PHOTO_TIMEOUT")), { once: true });
  });
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 90000);
  try {
    const data = await Promise.race([callHomeControlApi(body, { signal: controller.signal }), deadline]);
    if (activeMembershipContext?.memberUserId !== memberUserId || !isViewAllowed_("daily-study")) throw createHomeControlError("UNAUTHENTICATED");
    return data;
  } catch (error) {
    if (controller.signal.aborted) throw createHomeControlError("STUDY_PHOTO_TIMEOUT");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

async function callAuthenticatedDailyStudy_(payload) {
  if (!isViewAllowed_("daily-study") || !firebaseAuthService) throw createHomeControlError("FORBIDDEN");
  const { role, memberUserId } = activeMembershipContext;
  const checkAccess = () => {
    if (!isViewAllowed_("daily-study") || activeMembershipContext?.role !== role
        || activeMembershipContext?.memberUserId !== memberUserId) throw createHomeControlError("UNAUTHENTICATED");
  };
  const auth = await firebaseAuthService.getAuthEnvelope(false);
  if (!auth?.idToken) throw createHomeControlError("UNAUTHENTICATED");
  checkAccess();
  const url = globalThis.PALURU_READ_TRANSPORT_V2_CONFIG.v3BaseUrl + "/v2/family/study";
  const body = JSON.stringify(payload);
  const headers = () => ({ Authorization: "Bearer " + auth.idToken, "Content-Type": "application/json", "X-Paluru-Request-Id": crypto.randomUUID() });
  const controller = new AbortController();
  const { signal } = controller;
  let received = false;
  const read = async () => {
    let answer;
    try {
      const response = await fetch(url, { method: "POST", redirect: "error", signal, headers: headers(), body });
      received = true;
      answer = { ok: response.ok, data: await response.json() };
    } catch (_) {
      signal.throwIfAborted();
      checkAccess();
      // Study writes are create-only. Retry the exact body through an independent browser API.
      try {
        const response = await postDailyStudyXhr_(url, headers(), body, signal, () => { received = true; });
        answer = { ok: response.status >= 200 && response.status < 300, data: JSON.parse(response.responseText) };
      } catch (cause) {
        signal.throwIfAborted();
        checkAccess();
        throw createHomeControlError(received ? "DAILY_STUDY_UNREADABLE" : "DAILY_STUDY_NETWORK", { cause });
      }
    }
    checkAccess();
    if (!answer.ok) {
      if (answer.data?.error?.code === "FORBIDDEN") void refreshMembershipFeatures_?.("forbidden");
      throw createHomeControlError(answer.data?.error?.code || "STUDY_UNAVAILABLE");
    }
    return answer.data;
  };
  const timeout = createHomeControlError("DAILY_STUDY_TIMEOUT");
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(timeout);
      controller.abort(timeout);
    }, 25000);
  });
  try {
    return await Promise.race([read(), deadline]);
  } finally { clearTimeout(timer); }
}

async function postDailyStudyXhr_(url, headers, body, signal, onResponse) {
  const xhr = new XMLHttpRequest();
  const abort = () => xhr.abort();
  signal.addEventListener("abort", abort, { once: true });
  try {
    return await new Promise((resolve, reject) => {
      xhr.open("POST", url);
      for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
      xhr.onreadystatechange = () => { if (xhr.status !== 0) onResponse(); };
      xhr.onload = () => resolve(xhr);
      xhr.onerror = () => reject(new Error("Study XHR failed"));
      xhr.onabort = () => reject(signal.reason);
      xhr.send(body);
    });
  } finally { signal.removeEventListener("abort", abort); }
}

async function callAuthenticatedFamilySchedule_(payload) {
  if (!isViewAllowed_("family-schedules") || !firebaseAuthService) throw createHomeControlError("FORBIDDEN");
  const auth = await firebaseAuthService.getAuthEnvelope(false);
  if (!auth?.idToken || !isViewAllowed_("family-schedules")) throw createHomeControlError("FORBIDDEN");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(globalThis.PALURU_READ_TRANSPORT_V2_CONFIG.familySchedulesBaseUrl + "/v2/read/family-schedules", {
      method: "POST", cache: "no-store", redirect: "error", signal: controller.signal,
      headers: { Authorization: "Bearer " + auth.idToken, "Content-Type": "application/json", "X-Paluru-Request-Id": crypto.randomUUID() },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      let code = "FAMILY_SCHEDULE_UNAVAILABLE";
      try {
        const responseCode = (await response.json())?.error?.code;
        if (["FAMILY_SCHEDULE_NOT_PUBLISHED", "FORBIDDEN"].includes(responseCode)) code = responseCode;
      } catch (_) {}
      if (code === "FORBIDDEN") void refreshMembershipFeatures_?.("forbidden");
      throw createHomeControlError(code);
    }
    return await response.json();
  } finally { clearTimeout(timer); }
}

async function callAuthenticatedKazOsV3Dashboard_() {
  if (!isViewAllowed_("kaz-os")
      || activeMembershipContext?.role !== "admin"
      || selectedKazOsReadTransport_("dashboardV3") !== "DIRECT_V2") {
    throw createHomeControlError("FORBIDDEN");
  }
  return callDirectKazOsRead_("dashboardV3");
}

async function callAuthenticatedKazOsContext_() {
  if (!isViewAllowed_("kaz-os")
      || activeMembershipContext?.role !== "admin"
      || selectedKazOsReadTransport_("context") !== "DIRECT_V2") {
    throw createHomeControlError("FORBIDDEN");
  }
  return callDirectKazOsRead_("context");
}

async function callAuthenticatedKazOsDevelopmentMetrics_() {
  if (!isViewAllowed_("kaz-os")
      || activeMembershipContext?.role !== "admin"
      || selectedKazOsReadTransport_("developmentMetrics") !== "DIRECT_V2") {
    throw createHomeControlError("FORBIDDEN");
  }
  return callDirectKazOsRead_("developmentMetrics");
}

async function callAuthenticatedKazOsAiEngine_() {
  if (!isViewAllowed_("kaz-os")
      || activeMembershipContext?.role !== "admin"
      || selectedKazOsReadTransport_("aiEngine") !== "DIRECT_V2") {
    throw createHomeControlError("FORBIDDEN");
  }
  return callDirectKazOsRead_("aiEngine");
}

async function callAuthenticatedKazOsAiObservation_(payload) {
  if (!isViewAllowed_("kaz-os")
      || activeMembershipContext?.role !== "admin"
      || selectedKazOsReadTransport_("aiObservation") !== "DIRECT_V2") {
    throw createHomeControlError("FORBIDDEN");
  }
  const adapter = globalThis.PALURUReadTransportV2;
  if (!adapter || typeof adapter.create !== "function" || !firebaseAuthService)
    throw createHomeControlError("DIRECT_READ_UNAVAILABLE");
  const client = adapter.create({
    config: globalThis.PALURU_READ_TRANSPORT_V2_CONFIG,
    fetchImpl: globalThis.fetch.bind(globalThis),
    getAuthEnvelope: forceRefresh => firebaseAuthService.getAuthEnvelope(forceRefresh),
    diagnostics: transportDiagnostics_(),
    timeoutMs: Math.max(KAZ_OS_READ_TIMEOUT_MS, 20000),
    retryDelayMs: KAZ_OS_READ_RETRY_DELAY_MS,
  });
  return client.aiObservation(payload);
}

async function callAuthenticatedKazOsAiProgressStatus_(payload) {
  if (!isViewAllowed_("kaz-os")
      || activeMembershipContext?.role !== "admin"
      || selectedKazOsReadTransport_("aiObservation") !== "DIRECT_V2") {
    throw createHomeControlError("FORBIDDEN");
  }
  const adapter = globalThis.PALURUReadTransportV2;
  if (!adapter || typeof adapter.create !== "function" || !firebaseAuthService)
    throw createHomeControlError("DIRECT_READ_UNAVAILABLE");
  const client = adapter.create({
    config: globalThis.PALURU_READ_TRANSPORT_V2_CONFIG,
    fetchImpl: globalThis.fetch.bind(globalThis),
    getAuthEnvelope: forceRefresh => firebaseAuthService.getAuthEnvelope(forceRefresh),
    diagnostics: transportDiagnostics_(),
    timeoutMs: Math.max(KAZ_OS_READ_TIMEOUT_MS, 20000),
    retryDelayMs: KAZ_OS_READ_RETRY_DELAY_MS,
  });
  return client.aiProgressStatus(payload);
}

async function callAuthenticatedKazOsOverview_() {
  if(!isViewAllowed_('kaz-os')||activeMembershipContext?.role!=='admin'
    ||selectedKazOsReadTransport_('overview')!=='DIRECT_V2')throw createHomeControlError('FORBIDDEN');
  return callDirectKazOsRead_('overview');
}
async function callAuthenticatedAiRoutines_() {
  if (!isViewAllowed_("ai-routines") || selectedKazOsReadTransport_("routines") !== "DIRECT_V2") throw createHomeControlError("FORBIDDEN");
  return callDirectKazOsRead_("routines");
}
async function callAuthenticatedKazOsAutonomousWork_() {
  if(!isViewAllowed_('kaz-os')||activeMembershipContext?.role!=='admin'
    ||selectedKazOsReadTransport_('autonomousWork')!=='DIRECT_V2')throw createHomeControlError('FORBIDDEN');
  return callDirectKazOsRead_('autonomousWork');
}
async function callAuthenticatedKazOsAutonomousReview_(payload) {
  if(!isViewAllowed_('kaz-os')||activeMembershipContext?.role!=='admin'
    ||selectedKazOsReadTransport_('autonomousReview')!=='DIRECT_V2')throw createHomeControlError('FORBIDDEN');
  const adapter=globalThis.PALURUReadTransportV2;
  if(!adapter?.create||!firebaseAuthService)throw createHomeControlError('DIRECT_READ_UNAVAILABLE');
  return adapter.create({config:globalThis.PALURU_READ_TRANSPORT_V2_CONFIG,
    fetchImpl:globalThis.fetch.bind(globalThis),getAuthEnvelope:refresh=>firebaseAuthService.getAuthEnvelope(refresh),
    diagnostics:transportDiagnostics_(),timeoutMs:Math.max(KAZ_OS_READ_TIMEOUT_MS,20000),
    retryDelayMs:KAZ_OS_READ_RETRY_DELAY_MS}).autonomousReview(payload);
}

async function callAuthenticatedKazOsV3Inbox_() {
  if (!globalThis.PALURU_KAZ_OS_V3_PREVIEW_ENABLED || !isViewAllowed_("kaz-os")
      || activeMembershipContext?.role !== "admin"
      || selectedKazOsReadTransport_("inboxV3") !== "DIRECT_V2") {
    throw createHomeControlError("FORBIDDEN");
  }
  return callDirectKazOsRead_("inboxV3");
}

async function callAuthenticatedKazOsToday_() {
  if (!isViewAllowed_("kaz-os") || activeMembershipContext?.role !== "admin") throw createHomeControlError("FORBIDDEN");
  if (selectedKazOsReadTransport_("today") === "DIRECT_V2") {
    return callDirectKazOsRead_("today");
  }
  return callHomeControlReadOnlyApi_(buildMemoCredentialPayload("kazOs.today.get"));
}

async function callAuthenticatedKazOsInbox_() {
  if (!isViewAllowed_("kaz-os") || activeMembershipContext?.role !== "admin") throw createHomeControlError("FORBIDDEN");
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi || typeof cryptoApi.randomUUID !== "function") throw createHomeControlError("KAZ_TRACE_UNAVAILABLE");
  const requestId = cryptoApi.randomUUID();
  const diagnostics = transportDiagnostics_();
  const diagnostic = diagnostics?.start("kaz_read", "kazOs.inbox.get", requestId);
  const transportType = selectedKazOsReadTransport_("inbox");
  const result = transportType === "DIRECT_V2"
    ? await callDirectKazOsRead_("inbox", requestId)
    : await callHomeControlReadOnlyApi_({
      ...buildMemoCredentialPayload("kazOs.inbox.get"),
      request_id: requestId,
    });
  if (diagnostics?.recordInboxRevisionFingerprints) {
    await diagnostics.recordInboxRevisionFingerprints(diagnostic, result, transportType);
  }
  return result;
}

async function callAuthenticatedKazOsInboxAnswer_(answer) {
  if (!isViewAllowed_("kaz-os") || activeMembershipContext?.role !== "admin") throw createHomeControlError("FORBIDDEN");
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi || typeof cryptoApi.randomUUID !== "function") throw createHomeControlError("KAZ_TRACE_UNAVAILABLE");
  const requestId = cryptoApi.randomUUID();
  const diagnostics = transportDiagnostics_();
  const diagnostic = diagnostics?.start("kaz_answer", "kazOs.inbox.answer", requestId);
  const startedAt = Date.now();
  try {
    const result = await callHomeControlApi({
      ...buildMemoCredentialPayload("kazOs.inbox.answer"),
      request_id: requestId,
      transport_attempt: 1,
      decision_id: answer?.decision_id,
      question_revision: answer?.question_revision,
      source_revision_references: answer?.source_revision_references,
      selected_option: answer?.selected_option,
      candidate_ref: answer?.candidate_ref,
      candidate_revision: answer?.candidate_revision,
      work_fields: answer?.work_fields,
      reason: answer?.reason ?? null,
      idempotency_key: answer?.idempotency_key,
    });
    diagnostics?.record(diagnostic, {
      attempt: 1,
      elapsedMs: Date.now() - startedAt,
      classification: "none",
      backendStage: "ANSWER_COMPLETE",
      outcome: "success",
    });
    return result;
  } catch (error) {
    if (error?.code === "HOME_CONTROL_UNAVAILABLE") {
      error.transportDiagnosticContext = diagnostic;
      error.transportDiagnosticElapsedMs = Math.max(0, Date.now() - startedAt);
    } else {
      diagnostics?.record(diagnostic, {
        attempt: 1,
        elapsedMs: Date.now() - startedAt,
        classification: diagnostics.classifyError(error),
        httpStatus: Number.isFinite(error?.httpStatus) ? error.httpStatus : null,
        backendStage: "ANSWER_REJECTED",
        outcome: "unresolved",
        errorCode: error?.code || null,
      });
    }
    throw error;
  }
}

function applyMembershipCapabilityVisibility_() {
  const canReadHome = hasMembershipCapability_("home.read");
  const canSubmitFamilyInbox = hasMembershipCapability_("family.inbox.submit");
  if (todayParuru) todayParuru.hidden = !canReadHome;
  const homeFeatureLauncher = document.querySelector(".home-feature-launcher");
  if (homeFeatureLauncher) homeFeatureLauncher.hidden = !canReadHome;
  const homeMemoQuick = document.querySelector("#homeMemoQuick");
  if (homeMemoQuick) homeMemoQuick.hidden = !hasMembershipCapability_("memo.self.create");
  const consultOption = askPaluruButton && typeof askPaluruButton.closest === "function"
    ? askPaluruButton.closest(".paluru-action-option")
    : null;
  if (consultOption) consultOption.hidden = !canReadHome;
  if (familyInboxForm) familyInboxForm.hidden = !canSubmitFamilyInbox;
  if (familyInboxReviewSection) familyInboxReviewSection.hidden = !hasMembershipCapability_("family.inbox.review");
  if (!hasMembershipCapability_("calendar.family.create")) hideCalendarSyncPanel("home");
  if (!hasMembershipCapability_("calendar.family.edit_own")) hideCalendarSyncPanel("detail");
}

function normalizeCalendarMemberSelection(value) {
  const allowed = ["father", "mother", "son1", "daughter1", "son2", "daughter2", "family"];
  const source = Array.isArray(value) ? value : String(value || "").split(",");
  const selected = source
    .map((entry) => String(entry || "").trim())
    .filter((entry) => allowed.includes(entry));
  return selected.length > 0 ? [...new Set(selected)] : [...DEFAULT_PROFILE.selectedCalendarMemberKeys];
}

function resolveCalendarMemberKeysForServer(value) {
  const aliases = {
    father: "father", mother: "mother", son1: "eldest_son", eldest_son: "eldest_son",
    daughter1: "eldest_daughter", eldest_daughter: "eldest_daughter", son2: "second_son", second_son: "second_son",
    daughter2: "youngest_daughter", youngest_daughter: "youngest_daughter", family: "family",
  };
  return [...new Set(normalizeCalendarMemberSelection(value).map((entry) => aliases[entry]).filter(Boolean))];
}

function renderCalendarMemberSelection(profile) {
  if (!profileCalendarMembers) {
    return;
  }
  const selected = normalizeCalendarMemberSelection(profile.selectedCalendarMemberKeys);
  profileCalendarMembers.querySelectorAll("input[type='checkbox']").forEach((input) => {
    input.checked = selected.includes(input.value);
  });
  if (profileIncludeUnknownCalendarEvents) {
    profileIncludeUnknownCalendarEvents.checked = Boolean(profile.includeUnknownCalendarEvents);
  }
}

function readCalendarMemberSelectionFromForm() {
  if (!profileCalendarMembers) {
    return [...DEFAULT_PROFILE.selectedCalendarMemberKeys];
  }
  const selected = [...profileCalendarMembers.querySelectorAll("input[type='checkbox']:checked")]
    .map((input) => input.value);
  return normalizeCalendarMemberSelection(selected);
}

function normalizeUserId(value) {
  return String(value || "").trim().replace(/[^a-zA-Z0-9_-]/g, "");
}

function getRollingCalendarRequestPlan(nowMs, startTime) {
  const parts = getTokyoDateTimeParts(nowMs);
  const today = `${parts.year}-${padTwo(parts.month)}-${padTwo(parts.day)}`;
  const tomorrow = addRollingDays(today, 1);
  const threshold = normalizeClockTime(startTime) || DEFAULT_TOMORROW_SCHEDULE_START_TIME;
  const currentTime = `${padTwo(parts.hour)}:${padTwo(parts.minute)}`;
  return { today, tomorrow, includeTomorrow: currentTime >= threshold };
}

function getTokyoDateTimeParts(epochMs) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: TOKYO_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const values = {};
  formatter.formatToParts(new Date(epochMs)).forEach((part) => {
    if (part.type !== "literal") values[part.type] = Number(part.value);
  });
  return values;
}

function addRollingDays(dateValue, days) {
  const normalized = normalizeRollingDate(dateValue);
  const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "";
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  return `${date.getUTCFullYear()}-${padTwo(date.getUTCMonth() + 1)}-${padTwo(date.getUTCDate())}`;
}

function normalizeRollingDate(value) {
  const match = String(value || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : "";
}

function buildRollingDateTime(dateValue, timeValue) {
  const date = normalizeRollingDate(dateValue);
  const time = normalizeClockTime(String(timeValue || "").slice(0, 5));
  return date && time ? `${date} ${time}` : "";
}

function parseTokyoCandidateDateTime(value) {
  const text = String(value || "").trim();
  const localMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (localMatch) {
    return Date.UTC(
      Number(localMatch[1]),
      Number(localMatch[2]) - 1,
      Number(localMatch[3]),
      Number(localMatch[4]) - 9,
      Number(localMatch[5]),
      Number(localMatch[6] || 0)
    );
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) {
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function padTwo(value) {
  return String(value).padStart(2, "0");
}

function getNextNotificationBoundaryAt(items, nowMs, startTime) {
  const plan = getRollingCalendarRequestPlan(nowMs, startTime);
  const thresholdParts = (normalizeClockTime(startTime) || DEFAULT_TOMORROW_SCHEDULE_START_TIME).split(":").map(Number);
  const boundaries = [tokyoLocalDateTimeToEpoch(addRollingDays(plan.today, 1), 0, 0)];
  const threshold = tokyoLocalDateTimeToEpoch(plan.today, thresholdParts[0], thresholdParts[1]);
  if (threshold > nowMs) boundaries.push(threshold);
  (Array.isArray(items) ? items : []).filter(isGoogleCalendarCandidate).forEach((item) => {
    if (item.allDay === true) return;
    const endMs = parseTokyoCandidateDateTime(item.endAt || buildRollingDateTime(item.eventEnd, item.eventEndTime));
    if (endMs !== null && endMs > nowMs) boundaries.push(endMs);
  });
  return Math.min(...boundaries.filter((value) => Number.isFinite(value) && value > nowMs));
}

function tokyoLocalDateTimeToEpoch(dateValue, hour, minute) {
  const match = normalizeRollingDate(dateValue).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return NaN;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(hour) - 9, Number(minute));
}

function scheduleNotificationBoundary(items) {
  if (notificationBoundaryTimerId !== null) {
    window.clearTimeout(notificationBoundaryTimerId);
    notificationBoundaryTimerId = null;
  }
  if (!notificationBoundaryTimerEnabled) return;
  const nowMs = Date.now();
  const boundaryAt = getNextNotificationBoundaryAt(items, nowMs, getTomorrowScheduleStartTime());
  if (!Number.isFinite(boundaryAt)) return;
  notificationBoundaryTimerId = window.setTimeout(() => {
    notificationBoundaryTimerId = null;
    loadNotificationCandidates({ force: true });
  }, Math.max(1, boundaryAt - nowMs + 25));
}

function normalizeCalendarTarget(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return ["family", "personal", "shared"].includes(normalized) ? normalized : "family";
}

function inferCategory(memo, selectedCategory) {
  if (selectedCategory !== "未分類") {
    return "";
  }

  const normalizedMemo = memo.toLowerCase();
  const matchedRule = Object.entries(categoryRules).find(([, keywords]) =>
    keywords.some((keyword) => normalizedMemo.includes(keyword.toLowerCase()))
  );

  return matchedRule ? matchedRule[0] : "";
}

function getCategoryColor(category) {
  return CATEGORY_COLORS[category] || CATEGORY_COLORS.未分類;
}

function formatCreatedAt(value) {
  if (!value) {
    return "";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return new Intl.DateTimeFormat("ja-JP", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Tokyo",
  }).format(date);
}

function formatDateTimeLabel(dateValue, timeValue = "") {
  const safeDate = normalizeDateInputValue(dateValue);
  const safeTime = normalizeTimeLabel(timeValue);
  const dateParts = parseYmd(safeDate);
  if (!dateParts) {
    return safeTime;
  }

  const today = getTodayTokyoParts();
  const includeYear = dateParts.year !== today.year;
  const dateLabel = includeYear
    ? `${dateParts.year}年${dateParts.month}月${dateParts.day}日`
    : `${dateParts.month}月${dateParts.day}日`;

  return [dateLabel, safeTime].filter(Boolean).join(" ");
}

function formatDateJa(dateValue) {
  const safeDate = normalizeDateInputValue(dateValue);
  const dateParts = parseYmd(safeDate);
  if (!dateParts) {
    return "";
  }

  return `${dateParts.month}/${dateParts.day}`;
}

function formatTimeJa(timeValue) {
  return normalizeTimeLabel(timeValue);
}

function formatItemDateTime(item) {
  const type = normalizeType(item.type);
  if (type === "event") {
    const start = formatDateTimeLabel(item.eventStart, item.eventStartTime);
    if (!start) {
      return "";
    }

    const endDate = normalizeDateInputValue(item.eventEnd);
    if (!endDate) {
      return start;
    }

    const endTime = normalizeTimeLabel(item.eventEndTime);
    const sameDay = endDate && endDate === normalizeDateInputValue(item.eventStart);
    const end = sameDay ? endTime : formatDateTimeLabel(endDate, endTime);
    return end ? `${start}〜${end}` : start;
  }

  if (type === "task") {
    return formatDateTimeLabel(item.dueDate, item.dueTime);
  }

  if (type === "reminder") {
    return formatDateTimeLabel(getReminderDateValue(item), getReminderTimeValue(item));
  }

  return "";
}

function getDueStatusLabel(item) {
  const type = normalizeType(item.type);
  if (type !== "task" || !item.dueDate) {
    return null;
  }

  const due = parseYmd(item.dueDate);
  if (!due) {
    return null;
  }

  const today = getTodayTokyoParts();
  const diffDays = getDateOnlyEpochDay(due) - getDateOnlyEpochDay(today);

  if (diffDays < 0) {
    return { key: "overdue", label: "期限切れ" };
  }

  if (diffDays === 0) {
    return { key: "today", label: "今日" };
  }

  if (diffDays === 1) {
    return { key: "tomorrow", label: "明日" };
  }

  return null;
}

function parseYmd(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return null;
  }

  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

function normalizeTimeLabel(value) {
  return normalizeTimeInputValue(value);
}

function normalizeDateInputValue(value) {
  const text = String(value || "").trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match || Number(match[1]) <= 1900) {
    return "";
  }

  return `${match[1]}-${match[2]}-${match[3]}`;
}

function getReminderDateValue(item) {
  return normalizeDateInputValue(item.reminderDate || item.remindAt);
}

function getReminderTimeValue(item) {
  return normalizeTimeLabel(item.reminderTime || item.remindAt);
}

function buildReminderAtValue(dateValue, timeValue) {
  const date = normalizeDateInputValue(dateValue);
  const time = normalizeTimeLabel(timeValue);
  if (!date) {
    return "";
  }

  return time ? `${date} ${time}:00` : date;
}

function normalizeEditableStatus(status) {
  const normalized = String(status || "inbox").trim().toLowerCase();
  if (["done", "completed", "complete"].includes(normalized)) {
    return "Done";
  }
  if (["cancelled", "canceled", "deleted"].includes(normalized)) {
    return "cancelled";
  }
  return "inbox";
}

function parseLocalDateTimeValue(dateValue, timeValue = "") {
  const dateParts = parseYmd(dateValue);
  if (!dateParts) {
    return Number.MAX_SAFE_INTEGER;
  }

  const timeMatch = String(timeValue || "").match(/^(\d{1,2}):(\d{2})/);
  const hour = timeMatch ? Number(timeMatch[1]) : 0;
  const minute = timeMatch ? Number(timeMatch[2]) : 0;
  return Date.UTC(dateParts.year, dateParts.month - 1, dateParts.day, hour, minute);
}

function parseCreatedAtValue(value) {
  if (!value) {
    return 0;
  }

  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function parseSortableDateValue(value) {
  if (!value) {
    return null;
  }

  const text = String(value).trim();
  const localMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (localMatch) {
    return new Date(
      Number(localMatch[1]),
      Number(localMatch[2]) - 1,
      Number(localMatch[3]),
      Number(localMatch[4] || 0),
      Number(localMatch[5] || 0),
      Number(localMatch[6] || 0)
    ).getTime();
  }

  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? null : parsed;
}

function getTodayTokyoParts() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  return {
    year: Number(parts.find((part) => part.type === "year")?.value),
    month: Number(parts.find((part) => part.type === "month")?.value),
    day: Number(parts.find((part) => part.type === "day")?.value),
  };
}

function getDateOnlyEpochDay(parts) {
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / 86400000);
}

function epochDayToYmd(epochDay) {
  const date = new Date(epochDay * 86400000);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function shouldShowInToday(item, targetParts) {
  if (!isInboxItem(item)) {
    return false;
  }

  const today = getDateOnlyEpochDay(targetParts);
  const todayYmd = epochDayToYmd(today);
  if (normalizeDateInputValue(item.eventStart) === todayYmd) {
    return true;
  }

  const dueParts = parseYmd(normalizeDateInputValue(item.dueDate));
  if (dueParts) {
    const diffDays = getDateOnlyEpochDay(dueParts) - today;
    if (diffDays <= 0 || (isShoppingItem(item) && diffDays <= 7)) {
      return true;
    }
  }

  if (getReminderDateValue(item) === todayYmd) {
    return true;
  }

  return isFollowupNeeded(item);
}

function isShoppingItem(item) {
  return ["shopping", "買い物", "purchase", "buy"].includes(String(item?.type || "").trim().toLowerCase());
}

function getCandidateTimeSortValue(candidate) {
  const time = normalizeTimeLabel(candidate.eventStartTime || candidate.dueTime || getReminderTimeValue(candidate));
  const match = time.match(/^(\d{2}):(\d{2})$/);
  if (!match) {
    return 9999;
  }

  return Number(match[1]) * 60 + Number(match[2]);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function loadDummyItems() {
  return JSON.parse(localStorage.getItem(DUMMY_STORAGE_KEY) || "[]");
}

function saveDummyItems(items) {
  localStorage.setItem(DUMMY_STORAGE_KEY, JSON.stringify(items));
}

function dummyHomeAgent(payload) {
  const messageText = String(payload.message || "");
  return Promise.resolve({
    success: true,
    result: {
      summary: messageText.includes("給食")
        ? "今日の給食は確認できる分だけ見といたよ。"
        : "今日は予定と持ち物、ざっと見といたよ。",
      schedule: [],
      school: messageText.includes("給食") ? "あり" : "",
      lunch: messageText.includes("給食") ? "サンプル給食" : "",
      weather: messageText.includes("傘") ? { condition: "雨", temperature: "28℃", precipitation: "60%" } : "",
      suggestedItems: messageText.includes("傘") ? ["傘"] : [],
      warnings: [],
      actionCandidates: [],
    },
  });
}

function dummyCreate(payload) {
  const id = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`;
  const type = payload.memo.includes("授業参観") || payload.memo.includes("歯医者") ? "event" : "";
  const eventStart = payload.memo.includes("授業参観") ? "2026-07-20" : "";
  const eventStartTime = payload.memo.includes("13時半") ? "13:30" : "";
  const item = {
    id,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    title: payload.memo.slice(0, 20),
    memo: payload.memo,
    category: payload.category || "未分類",
    type,
    status: payload.action === "createWithAI" ? "inbox" : "Inbox",
    priority: payload.priority || "Normal",
    source: payload.action === "createWithAI" ? "ai" : "PWA",
    tags: payload.tags || "[]",
    needsFollowup: false,
    followupQuestion: "",
    aiSummary: "",
    aiComment: "",
    confidence: "",
    eventStart,
    eventStartTime,
    userId: payload.userId || "",
    userDisplayName: payload.userDisplayName || "",
    calendarSuffix: payload.calendarSuffix || "",
    deviceId: payload.deviceId || "",
    visibility: payload.visibility || "private",
    calendarSyncStatus: type === "event" ? "pending" : "not_required",
    calendarEventId: "",
  };
  saveDummyItems([item, ...loadDummyItems()]);
  if (payload.action === "createWithAI") {
    return Promise.resolve({ success: true, item });
  }
  return Promise.resolve({ success: true, data: { id }, message: "saved" });
}

function dummyAnswerFollowup(payload) {
  let updatedItem = null;
  const items = loadDummyItems().map((item) => {
    if (item.id !== payload.id) {
      return item;
    }

    updatedItem = {
      ...item,
      dueDate: payload.answerDate || item.dueDate || payload.answer || "",
      dueTime: payload.answerTime || item.dueTime || "",
      needsFollowup: false,
      followupQuestion: "",
      followupInputType: "",
      updatedAt: new Date().toISOString(),
    };
    return updatedItem;
  });
  saveDummyItems(items);

  if (!updatedItem) {
    return Promise.resolve({ success: false, message: "not found" });
  }

  return Promise.resolve({ success: true, item: updatedItem, message: "followup answered" });
}

function dummyNotificationCandidates(userId) {
  const target = getTodayTokyoParts();
  const targetDay = getDateOnlyEpochDay(target);
  const items = loadDummyItems()
    .filter((item) => !userId || item.userId === userId)
    .filter(isDummyNotificationSource)
    .map((item, index) => buildDummyNotificationCandidate(item, index, targetDay))
    .filter((item) => item.reasons.length > 0)
    .sort(sortDummyNotificationCandidates)
    .slice(0, 10)
    .map(({ sortIndex, ...item }) => item);

  return Promise.resolve({
    success: true,
    targetDate: `${target.year}-${String(target.month).padStart(2, "0")}-${String(target.day).padStart(2, "0")}`,
    count: items.length,
    items,
  });
}

function isDummyNotificationSource(item) {
  return shouldShowInToday(item, getTodayTokyoParts());
}

function buildDummyNotificationCandidate(item, index, targetDay) {
  const title = item.title || item.memo?.slice(0, 20) || "無題";
  const reasons = getDummyNotificationReasons(item, targetDay);
  return {
    id: item.id,
    title,
    type: item.type || "",
    category: item.category || "",
    priority: normalizePriority(item.priority),
    dueDate: normalizeDateInputValue(item.dueDate),
    dueTime: normalizeTimeLabel(item.dueTime),
    eventStart: normalizeDateInputValue(item.eventStart),
    eventStartTime: normalizeTimeLabel(item.eventStartTime),
    eventEnd: normalizeDateInputValue(item.eventEnd),
    eventEndTime: normalizeTimeLabel(item.eventEndTime),
    remindAt: item.remindAt || "",
    needsFollowup: isFollowupNeeded(item),
    reasons,
    notificationLevel: getDummyNotificationLevel(reasons),
    message: buildDummyNotificationMessage(title, reasons),
    userId: item.userId || "",
    userDisplayName: item.userDisplayName || "",
    createdAt: item.createdAt || "",
    sortIndex: index,
  };
}

function getDummyNotificationReasons(item, targetDay) {
  const reasons = [];
  const targetDate = epochDayToYmd(targetDay);
  const type = normalizeType(item.type);
  if (type === "event" && normalizeDateInputValue(item.eventStart) === targetDate) {
    reasons.push(normalizeTimeLabel(item.eventStartTime) ? "event_today_timed" : "event_today");
  }

  const due = parseYmd(item.dueDate);
  if (due) {
    const diff = getDateOnlyEpochDay(due) - targetDay;
    if (diff < 0) {
      reasons.push("overdue");
    } else if (diff === 0) {
      reasons.push(isShoppingItem(item) ? "due_today" : (normalizeTimeLabel(item.dueTime) ? "due_today_timed" : "due_today"));
    } else if (isShoppingItem(item) && diff === 1) {
      reasons.push("due_tomorrow");
    } else if (isShoppingItem(item) && diff <= 7) {
      reasons.push("due_within_7_days");
    }
  }

  if (getReminderDateValue(item) === targetDate) {
    reasons.push("reminder_today");
  }

  if (isFollowupNeeded(item)) {
    reasons.push("followup_required");
  }

  const priority = normalizePriority(item.priority);
  if (priority === "Urgent") {
    reasons.push("urgent");
  } else if (priority === "High") {
    reasons.push("high_priority");
  }

  return reasons;
}

function sortDummyNotificationCandidates(a, b) {
  const reasonOrder = ["overdue", "event_today_timed", "calendar_event_today_timed", "due_today_timed", "due_today", "reminder_today", "event_today", "calendar_event_today", "urgent", "followup_required", "due_tomorrow", "due_within_7_days", "high_priority"];
  const rankA = Math.min(...a.reasons.map((reason) => reasonOrder.indexOf(reason)).filter((rank) => rank >= 0));
  const rankB = Math.min(...b.reasons.map((reason) => reasonOrder.indexOf(reason)).filter((rank) => rank >= 0));
  if (rankA !== rankB) {
    return rankA - rankB;
  }

  const timeA = getCandidateTimeSortValue(a);
  const timeB = getCandidateTimeSortValue(b);
  if (timeA !== timeB) {
    return timeA - timeB;
  }

  const createdA = parseSortableDateValue(a.createdAt) || 0;
  const createdB = parseSortableDateValue(b.createdAt) || 0;
  if (createdA !== createdB) {
    return createdB - createdA;
  }

  return a.sortIndex - b.sortIndex;
}

function getDummyNotificationLevel(reasons) {
  if (reasons.includes("overdue") || reasons.includes("urgent")) {
    return "critical";
  }

  if (reasons.includes("due_today") || reasons.includes("followup_required")) {
    return "high";
  }

  return "normal";
}

function buildDummyNotificationMessage(title, reasons) {
  let message = "";
  if (reasons.includes("overdue")) {
    message = PARURU_MESSAGES.notificationMessage.overdue(title);
  } else if (reasons.includes("event_today_timed") || reasons.includes("event_today") || reasons.includes("reminder_today")) {
    message = title;
  } else if (reasons.includes("due_today") || reasons.includes("due_today_timed")) {
    message = PARURU_MESSAGES.notificationMessage.due_today(title);
  } else if (reasons.includes("urgent")) {
    message = PARURU_MESSAGES.notificationMessage.urgent(title);
  } else if (reasons.includes("followup_required")) {
    message = PARURU_MESSAGES.notificationMessage.followup_required(title);
  } else if (reasons.includes("due_tomorrow")) {
    message = PARURU_MESSAGES.notificationMessage.due_tomorrow(title);
  } else if (reasons.includes("due_within_7_days")) {
    message = PARURU_MESSAGES.notificationMessage.due_within_7_days(title);
  } else if (reasons.includes("high_priority")) {
    message = PARURU_MESSAGES.notificationMessage.high_priority(title);
  } else {
    message = PARURU_MESSAGES.notificationMessage.fallback(title);
  }
  return formatParuruLine_(message);
}

function dummySyncCalendar(payload) {
  let updatedItem = null;
  const items = loadDummyItems().map((item) => {
    if (item.id !== payload.id) {
      return item;
    }

    if (item.calendarEventId && item.calendarSyncStatus === "synced") {
      updatedItem = item;
      return item;
    }

    updatedItem = {
      ...item,
      calendarTitle: buildCalendarTitle(payload.calendarTitle, getCurrentProfile().calendarSuffix),
      calendarSyncStatus: "synced",
      calendarEventId: `dummy-calendar-${item.id}`,
      calendarName: "ファミリー",
      calendarSyncedAt: new Date().toISOString(),
      calendarStart: [payload.startDate, payload.startTime].filter(Boolean).join(" "),
      calendarEnd: [payload.endDate, payload.endTime].filter(Boolean).join(" "),
      calendarAllDay: payload.allDay,
      calendarLastError: "",
      status: normalizeType(item.type) === "event" ? "completed" : item.status,
      updatedAt: new Date().toISOString(),
    };
    return updatedItem;
  });
  saveDummyItems(items);

  if (!updatedItem) {
    return Promise.resolve({ success: false, message: "not found" });
  }

  return Promise.resolve({ success: true, item: updatedItem, message: "calendar synced" });
}

function dummyUpdateCalendar(payload) {
  let updatedItem = null;
  const items = loadDummyItems().map((item) => {
    if (item.id !== payload.id) {
      return item;
    }

    if (!item.calendarEventId) {
      updatedItem = item;
      return item;
    }

    updatedItem = {
      ...item,
      calendarTitle: buildCalendarTitle(payload.calendarTitle, getCurrentProfile().calendarSuffix),
      calendarSyncStatus: "synced",
      calendarSyncedAt: new Date().toISOString(),
      calendarStart: [payload.startDate, payload.startTime].filter(Boolean).join(" "),
      calendarEnd: [payload.endDate, payload.endTime].filter(Boolean).join(" "),
      calendarAllDay: payload.allDay,
      calendarLastError: "",
      updatedAt: new Date().toISOString(),
    };
    return updatedItem;
  });
  saveDummyItems(items);

  if (!updatedItem) {
    return Promise.resolve({ success: false, message: "not found" });
  }

  return Promise.resolve({ success: true, item: updatedItem, message: "calendar updated" });
}

function dummyUpdate(id, updates) {
  const items = loadDummyItems().map((item) => {
    if (item.id !== id) {
      return item;
    }

    const updatedItem = validateLocalItem({ ...item, ...updates, updatedAt: new Date().toISOString() });
    if (hasCalendarRelevantChanges(item, updatedItem)) {
      updatedItem.calendarSyncStatus = "update_required";
      updatedItem.calendarTitle = buildCalendarTitle(updatedItem.title || updatedItem.memo || "", getCurrentProfile().calendarSuffix);
      updatedItem.calendarLastError = "";
    }
    return updatedItem;
  });
  saveDummyItems(items);
  return Promise.resolve({ success: true, data: { id }, message: "updated" });
}

function validateLocalItem(item) {
  const validated = {
    ...item,
    dueDate: normalizeDateInputValue(item.dueDate),
    dueTime: normalizeTimeLabel(item.dueTime),
    eventStart: normalizeDateInputValue(item.eventStart),
    eventStartTime: normalizeTimeLabel(item.eventStartTime),
    eventEnd: normalizeDateInputValue(item.eventEnd),
    eventEndTime: normalizeTimeLabel(item.eventEndTime),
  };
  const type = normalizeType(validated.type);

  if (type === "task" && !validated.dueDate) {
    validated.needsFollowup = true;
    validated.followupQuestion = validated.followupQuestion || "いつまでにやる？";
    validated.followupInputType = "date";
  } else if (type === "event" && validated.eventStart) {
    validated.needsFollowup = false;
    validated.followupQuestion = "";
    validated.followupInputType = "";
  } else if (type === "event" && !validated.eventStart) {
    validated.needsFollowup = true;
    validated.followupQuestion = validated.followupQuestion || "いつの予定？";
    validated.followupInputType = "date";
  } else if (type === "reminder" && !getReminderDateValue(validated)) {
    validated.needsFollowup = true;
    validated.followupQuestion = validated.followupQuestion || "いつ通知する？";
    validated.followupInputType = "datetime";
  }

  return validated;
}

function dummyDelete(id) {
  saveDummyItems(loadDummyItems().filter((item) => item.id !== id));
  return Promise.resolve({ success: true, data: { id }, message: "deleted" });
}
