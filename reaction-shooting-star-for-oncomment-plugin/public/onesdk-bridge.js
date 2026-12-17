(function () {
  'use strict';

  const MAX_SCRIPT_RETRIES = 6;
  const RETRY_DELAY_MS = 15000;

  let started = false;
  let retryCount = 0;
  let retryTimer = null;
  let connectCheckTimer = null;
  let receivedConnectedEvent = false;
  let currentStatus = 'idle';
  let statusDetail = '';
  let statusListener = null;

  function setStatus(status, detail) {
    currentStatus = status;
    statusDetail = detail || '';
    if (typeof statusListener === 'function') {
      try {
        statusListener({ status: currentStatus, detail: statusDetail });
      } catch (err) {
        // ignore UI callback errors
      }
    }
  }

  function hasReactionPayload(payload) {
    if (!payload) return false;
    if (Array.isArray(payload)) return payload.length > 0;
    if (typeof payload === 'object') {
      if (Array.isArray(payload.reactions)) return payload.reactions.length > 0;
      if (Array.isArray(payload.data)) return payload.data.length > 0;
      if (payload.data && typeof payload.data === 'object' && Array.isArray(payload.data.reactions)) {
        return payload.data.reactions.length > 0;
      }
      return Object.keys(payload).length > 0;
    }
    return typeof payload === 'string' && payload.trim().length > 0;
  }

  function forwardReactions(clientId, payload) {
    if (!hasReactionPayload(payload)) return;

    fetch('/api/onecomme-reactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId, payload }),
    }).catch((err) => {
      console.warn('[ShootingStar OneSDKBridge] Failed to forward reactions:', err);
    });
  }

  function buildPermissions(sdk) {
    if (sdk && sdk.PERM && sdk.PERM.REACTION && typeof sdk.usePermission === 'function') {
      try {
        const built = sdk.usePermission([sdk.PERM.REACTION]);
        if (Array.isArray(built) && built.length > 0) {
          return built;
        }
      } catch (err) {
        // fallback to string array
      }
    }
    return ['reactions'];
  }

  function connectWithSdk(sdk, options) {
    const { host, port, clientId } = options;

    try {
      const permissions = buildPermissions(sdk);

      if (typeof sdk.setup === 'function') {
        sdk.setup({
          protocol: 'ws',
          host,
          port,
          permissions,
        });
      }

      if (typeof sdk.subscribe !== 'function') {
        setStatus('error', 'OneSDK.subscribe is unavailable');
        return;
      }

      receivedConnectedEvent = false;

      sdk.subscribe({
        action: 'connected',
        callback: () => {
          receivedConnectedEvent = true;
          if (connectCheckTimer) {
            clearTimeout(connectCheckTimer);
            connectCheckTimer = null;
          }
          setStatus('connected', `WebSocket確立 (${host}:${port})`);
        },
      });

      sdk.subscribe({
        action: 'reactions',
        callback: (response) => {
          forwardReactions(clientId, response);
        },
      });

      const startConnect = () => {
        if (typeof sdk.connect === 'function') {
          setStatus('connecting', `ws://${host}:${port} 接続中...`);
          Promise.resolve(sdk.connect()).then(
            () => {
              if (!receivedConnectedEvent) {
                setStatus('connecting', `接続応答待ち (${host}:${port})`);
                connectCheckTimer = setTimeout(() => {
                  connectCheckTimer = null;
                  if (!receivedConnectedEvent) {
                    setStatus(
                      'waiting',
                      `OneSDK 接続応答待ち (${host}:${port} / API設定を確認してください)`
                    );
                  }
                }, 5000);
              }
            },
            (err) => {
              setStatus('error', (err && err.message) || 'connect failed');
            }
          );
        } else {
          setStatus('error', 'OneSDK.connect is unavailable');
        }
      };

      if (typeof sdk.ready === 'function') {
        Promise.resolve(sdk.ready()).then(startConnect, startConnect);
      } else {
        startConnect();
      }
    } catch (err) {
      setStatus('error', (err && err.message) || 'setup failed');
    }
  }

  function loadOneSdkScript(options) {
    const { host, port } = options;

    if (window.OneSDK) {
      connectWithSdk(window.OneSDK, options);
      return;
    }

    const scriptUrl = `http://${host}:${port}/templates/preset/__origin/js/onesdk.js`;
    const script = document.createElement('script');
    script.src = scriptUrl;
    script.async = true;

    script.onload = () => {
      if (window.OneSDK) {
        connectWithSdk(window.OneSDK, options);
      } else {
        setStatus('error', 'onesdk.js loaded without window.OneSDK');
      }
    };

    script.onerror = () => {
      script.remove();
      if (retryCount < MAX_SCRIPT_RETRIES) {
        retryCount += 1;
        setStatus('waiting', `OneComme (${host}:${port}) 未接続・再試行待ち (${retryCount}/${MAX_SCRIPT_RETRIES})`);
        retryTimer = setTimeout(() => {
          retryTimer = null;
          loadOneSdkScript(options);
        }, RETRY_DELAY_MS);
      } else {
        setStatus('offline', `OneComme (${host}:${port}) に接続できませんでした`);
      }
    };

    setStatus('loading', scriptUrl);
    document.head.appendChild(script);
  }

  function start(config) {
    if (started) return;

    const opts = config || {};
    if (typeof opts.onStatusChange === 'function') {
      statusListener = opts.onStatusChange;
    }

    if (opts.enabled === false) {
      started = true;
      setStatus('disabled', 'config.json で無効化されています');
      return;
    }

    started = true;
    const host = (opts.host && String(opts.host).trim()) || 'localhost';
    const port = Number(opts.port) || 11180;
    const role = (opts.role && String(opts.role).trim()) || 'client';
    const clientId = `${role}-${Math.random().toString(36).slice(2, 10)}`;

    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }

    loadOneSdkScript({ host, port, clientId });
  }

  window.OneSDKReactionBridge = {
    start,
    getStatus() {
      return { status: currentStatus, detail: statusDetail };
    },
  };
})();
