<template>
  <div>
    <div v-if="state.showUpdateBanner" class="fixed top-0 left-0 right-0 z-[9999] bg-accent text-white p-4 flex gap-3 justify-center items-center shadow">
      <span>Nueva versión disponible</span>
      <button @click="reloadPage" class="px-3 py-1 bg-white text-accent font-semibold rounded cursor-pointer">Refrescar</button>
      <button @click="state.showUpdateBanner = false" class="px-3 py-1 border border-white rounded cursor-pointer">Cerrar</button>
    </div>

    <button v-show="state.showBell" @click="askNotifications" :class="state.showInstallButton? 'bottom-20' : 'bottom-6'" class="fixed right-6 bg-accent text-white rounded-full p-3 shadow hover:brightness-110 active:scale-95 cursor-pointer z-[9998]" title="Recibir notificaciones" aria-label="Activar notificaciones">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>
    </button>

    <button v-show="state.showInstallButton" @click="handleInstall" class="fixed bottom-6 right-6 bg-accent text-white rounded-full p-3 shadow hover:brightness-110 active:scale-95 cursor-pointer z-[9998]" title="Instalar app">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
        <path d="M12 16l4-5h-3V4h-2v7H8l4 5zm-7 2h14v2H5v-2z" />
      </svg>
    </button>
  </div>
</template>

<script setup>
import { ref, onMounted, onUnmounted } from "vue";
import { useData } from "vitepress";
import { useRegisterSW } from "virtual:pwa-register/vue";
import versions from "../../../public/icon-versions.json";
const v = (f) => versions[f] ? `?v=${versions[f]}` : "";

const { theme } = useData();
// Default to false so it doesn't flicker on already-installed apps
const state = ref({ showInstallButton: false, showUpdateBanner: false, showBell: false });
let deferredPrompt;

// Prevents setupNotifications() from running twice at once (e.g. mount-init
// racing with a manual bell click), which is what leaves a stale
// messaging.swRegistration reference around and triggers the Firebase
// pushManager crash.
let notificationsSetupInProgress = false;

// Swallow the known, unfixed Firebase Messaging SDK bug where an internal
// listener reads `.pushManager` off an undefined `swRegistration` after a
// service worker update or permission reset. This is not our bug — see
// https://github.com/firebase/firebase-js-sdk/issues/9213 — this just
// stops it from surfacing as an uncaught error in the page.
// Defined here (not attached) so onMounted/onUnmounted can add and remove
// the exact same reference instead of leaking a new listener per mount.
function handleUnhandledRejection(e) {
  if (e.reason && /pushManager/.test(String(e.reason.message || e.reason))) {
    e.preventDefault();
  }
}

// vite-plugin-pwa: detect when a new SW is waiting and trigger skipWaiting on demand
const { updateServiceWorker } = useRegisterSW({
  onNeedRefresh() {
    // A new SW is installed and waiting. We do NOT force a reload by default:
    // page navigations are already NetworkFirst (see sw.js) and /assets/* are
    // content-hashed, so the waiting SW is harmless and simply activates once
    // all tabs/the installed app are closed. Forcing skipWaiting + reload made
    // the page refresh itself a few seconds after load on every deploy.
    // Opt in per site via theme.pwa.autoReload = true (silent reload) or
    // theme.pwa.updateBanner = true ("Nueva versión disponible" banner).
    if (theme.value.pwa?.autoReload === true) {
      updateServiceWorker(true);
    } else if (theme.value.pwa?.updateBanner === true) {
      state.value.showUpdateBanner = true;
    }
  },
});

function reloadPage() {
  updateServiceWorker(true);
}

// Utility to detect iOS
const isIOS = () => {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
};

// Check if already installed/standalone
const isStandalone = () => {
  return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone;
};

// Wait for SW to be ready, but bail out quickly in dev mode (no SW registered)
const waitForSwReady = () =>
  Promise.race([
    navigator.serviceWorker.ready,
    new Promise((resolve) => setTimeout(() => resolve(null), 5000)),
  ]);

// ─── FCM notification setup ───
async function setupNotifications(alreadyGranted = false) {
  console.log("[FCM] setupNotifications ENTER");
  if (typeof __FIREBASE_CONFIG__ === "undefined" || !__FIREBASE_CONFIG__?.apiKey) {
    return; // FCM not configured (canary build / unconfigured site)
  }
  if (!__FCM_TOPIC__) return;   // no site slug → no topic → skip
  if (!__FCM_TOKEN_ENDPOINT__) return; // no endpoint → skip

  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;

  // iOS requires standalone (Home Screen) + user gesture for push permissions
  if (isIOS() && !isStandalone()) return;
  console.log("[FCM] guards passed — apiKey:", !!__FIREBASE_CONFIG__?.apiKey, "topic:", __FCM_TOPIC__ ? "yes" : "no", "endpoint:", __FCM_TOKEN_ENDPOINT__ ? "yes" : "no", "sw:", "serviceWorker" in navigator, "push:", "PushManager" in window);

  if (notificationsSetupInProgress) return; // already registering, don't race it
  notificationsSetupInProgress = true;

  try {
    console.log("[FCM] setup start");
    const permission = alreadyGranted ? "granted" : await Notification.requestPermission();
    console.log("[FCM] permission:", permission);
    if (permission !== "granted") {
      state.value.showBell = true;
      return;
    }
    state.value.showBell = false;

    // Loaded only once permission is granted, so most visitors never download Firebase.
    // Keep this after requestPermission(): iOS needs that call inside the user gesture.
    const [{ initializeApp, getApp }, { getMessaging, getToken, onMessage }] = await Promise.all([import("firebase/app"), import("firebase/messaging")]);

    let app;
    try {
      app = getApp();
    } catch {
      app = initializeApp(__FIREBASE_CONFIG__);
    }
    const messaging = getMessaging(app);
    const swRegistration = await waitForSwReady();
    console.log("[FCM] swRegistration ready");
    if (!swRegistration) return; // SW not ready

    if (!__FIREBASE_CONFIG__.vapidKey) {
      console.warn("FCM vapidKey missing; skipping getToken");
      return;
    }

    const token = await getToken(messaging, {
      vapidKey: __FIREBASE_CONFIG__.vapidKey,
      serviceWorkerRegistration: swRegistration,
    });
    console.log("[FCM] token:", token ? token.slice(0, 8) + "..." : null);

    if (!token) {
      console.warn("No FCM token received");
      return;
    }

    // POST token to the configured endpoint so it can subscribe the
    // token to the site's topic. The endpoint (config-api, a CF Worker)
    // uses the FCM HTTP API with a server key — the browser cannot
    // subscribe tokens to topics itself (web SDK limitation). See
    // firebase/firebase-js-sdk#5289.
    // Avoid hitting the endpoint on every load when the token hasn't changed.
    const cachedToken = typeof window !== "undefined" ? localStorage.getItem("fcm_token_v2") : null;
    console.log("[FCM] compare cached vs token — cached:", cachedToken ? "yes" : "no", "same?", cachedToken === token);
    if (cachedToken !== token) {
      console.log("[FCM] posting to endpoint");
      const res = await fetch(__FCM_TOKEN_ENDPOINT__, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, site: __FCM_TOPIC__ }),
      });
      // Only cache on success, so a failed subscription is retried on the next load.
      if (!res.ok) throw new Error(`topic subscription failed (${res.status})`);
      // New key: browsers that cached "fcm_token" after a failed request subscribe again.
      localStorage.setItem("fcm_token_v2", token);
      console.log("[FCM] endpoint posted + saved");
    }

    console.log(`FCM token registered for topic: ${__FCM_TOPIC__}`);

    // Foreground message handler — show an in-app notification when
    // the page is open and an FCM message arrives.
    onMessage(messaging, (payload) => {
      const notification = payload.notification || {};
      const data = payload.data || {};
      const title = notification.title || data.title || "Nueva notificación";
      const body = notification.body || data.body || "";
      const url = data.url || "/";
      // Use SW registration so clicks trigger notificationclick / clients.openWindow
      swRegistration.showNotification(title, {
        body,
        icon: `/icon-192.png${v("icon-192.png")}`,
        badge: `/icon-192.png${v("icon-192.png")}`,
        data: { url },
      });
    });
  } catch (err) {
    console.error("FCM setup error:", err);
  } finally {
    notificationsSetupInProgress = false;
    console.log("[FCM] finished (inProgress reset)");
  }
}

async function askNotifications() {
  await setupNotifications(false);
}

// Named (rather than inline/anonymous) so onUnmounted can remove the exact
// same reference — inline arrow functions can't be un-registered.
function handleBeforeInstallPrompt(e) {
  e.preventDefault();
  deferredPrompt = e;
  // Show button only if not already installed
  if (!isStandalone()) {
    state.value.showInstallButton = true;
  }
}

function handleAppInstalled() {
  state.value.showInstallButton = false;
  deferredPrompt = null;
}

// Tracks the "returning visitor" setupNotifications() timer so it can be
// cancelled if the component unmounts before the 5s delay elapses.
let notifyTimeoutId = null;

onMounted(() => {
  if (typeof window !== "undefined") {
    window.addEventListener("unhandledrejection", handleUnhandledRejection);
  }

  if (typeof window !== "undefined" && "serviceWorker" in navigator) {
    // --- LOGIC FOR ANDROID / CHROME / DESKTOP ---
    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);

    // --- LOGIC FOR IOS ---
    // Since iOS doesn't fire beforeinstallprompt, we manually check
    if (isIOS() && !isStandalone()) {
      state.value.showInstallButton = true;
    }

    window.addEventListener("appinstalled", handleAppInstalled);

    if (typeof Notification !== "undefined") {
      if (Notification.permission === "granted") {
        // RETURNING VISITOR FIX: permission was already granted in a past
        // session, so the bell is hidden and setupNotifications() would
        // otherwise never run again — meaning the FCM token never refreshes
        // and onMessage() (foreground notifications) never gets registered.
        // Re-run it silently on every load when permission is already granted.
        console.log("[FCM] onMounted -> calling setupNotifications (granted)");
        notifyTimeoutId = setTimeout(() => setupNotifications(true), 5000); // delay it 5s, just to make sure it does not block anything
      } else if (Notification.permission !== "denied") {
        // Bell-triggered notifications for users who haven't granted yet
        state.value.showBell = true;
      }
    }
  }
});

onUnmounted(() => {
  if (typeof window !== "undefined") {
    window.removeEventListener("unhandledrejection", handleUnhandledRejection);
    window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.removeEventListener("appinstalled", handleAppInstalled);
  }
  if (notifyTimeoutId) {
    clearTimeout(notifyTimeoutId);
    notifyTimeoutId = null;
  }
});

async function handleInstall() {
  // If we have the deferredPrompt (Android/Chrome)
  if (deferredPrompt) {
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === "accepted") {
      state.value.showInstallButton = false;
    }
    deferredPrompt = null;
  }
  // If iOS
  else if (isIOS()) {
    alert("Para instalar esta app en tu iPhone: pulsa el icono 'Compartir' de Safari y selecciona 'Añadir a la pantalla de inicio'.");
  }
}
</script>
