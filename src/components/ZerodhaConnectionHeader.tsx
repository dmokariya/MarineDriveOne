import React, { useState, useEffect } from 'react';
import { ZerodhaApiCredentials, KiteSessionHealth, ZerodhaFundsData } from '../types';
import { getTerminalAuthHeaders } from '../utils/authSession';
import { performManualStoragePrune, getLocalStorageUsageKB } from '../utils/safeStorage';
import { Key, ShieldCheck, AlertCircle, ExternalLink, RefreshCw, ChevronDown, ChevronUp, Copy, Check, Server, Globe, Save, Activity, Clock, CheckCircle2, Zap, Trash2, Wallet, Coins, HardDrive } from 'lucide-react';

interface ZerodhaConnectionHeaderProps {
  creds: ZerodhaApiCredentials;
  funds?: ZerodhaFundsData | null;
  onUpdateCreds: (newCreds: ZerodhaApiCredentials) => void;
  onDisconnect?: () => void;
  onRefreshFunds?: () => void;
  onUserActionFeedback?: (message: string) => void;
}

export const ZerodhaConnectionHeader: React.FC<ZerodhaConnectionHeaderProps> = ({
  creds,
  funds,
  onUpdateCreds,
  onDisconnect,
  onRefreshFunds,
  onUserActionFeedback
}) => {
  const [showSettings, setShowSettings] = useState(!creds.isConnected && !creds.apiKey);
  const [statusMessage, setStatusMessage] = useState<{ text: string; isError: boolean } | null>(null);
  const [isPinging, setIsPinging] = useState(false);
  const [sessionHealth, setSessionHealth] = useState<KiteSessionHealth | null>(null);
  
  // Server Info State (IP, Redirect URL, Postback URL)
  const [serverInfo, setServerInfo] = useState<{
    publicIp: string;
    ipv4: string;
    ipv6: string;
    subnetHint: string;
    redirectUrl: string;
    postbackUrl: string;
  }>({
    publicIp: 'Fetching...',
    ipv4: '',
    ipv6: '',
    subnetHint: '',
    redirectUrl: window.location.origin + '/',
    postbackUrl: window.location.origin + '/api/zerodha/postback'
  });
  
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const triggerFeedback = (msg: string) => {
    if (onUserActionFeedback) onUserActionFeedback(msg);
  };

  // Test live token ping & health against Zerodha Official API
  const handleTestSessionPing = async () => {
    setIsPinging(true);
    triggerFeedback('Pinging Zerodha Kite API gateway to verify live session token health...');
    try {
      const res = await fetch('/api/zerodha/ping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: creds.apiKey || localStorage.getItem('zerodha_api_key') || '',
          accessToken: creds.accessToken || sessionStorage.getItem('zerodha_access_token') || ''
        })
      });
      if (!res.ok) {
        setStatusMessage({
          text: `⚠️ Ping check failed (HTTP ${res.status}: ${res.statusText})`,
          isError: true
        });
        return;
      }
      const data = await res.json();
      setSessionHealth(data);
      if (data.isValid) {
        setStatusMessage({
          text: `✓ Zerodha Kite session active & healthy! Verified User: ${data.userName} (${data.userId}) • Ping: ${data.latencyMs}ms`,
          isError: false
        });
        triggerFeedback(`Zerodha session ping successful! Latency: ${data.latencyMs}ms`);
      } else {
        setStatusMessage({
          text: `⚠️ ${data.message || 'Zerodha session expired or invalid. Please re-authenticate with Kite.'}`,
          isError: true
        });
      }
    } catch (err: any) {
      setStatusMessage({
        text: `Ping check failed: ${err.message || 'Gateway unreachable'}`,
        isError: true
      });
    } finally {
      setIsPinging(false);
    }
  };

  // Fetch Server Outbound IP and URL information from server.ts
  useEffect(() => {
    fetch('/api/zerodha/ip')
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then(data => {
        if (data.success) {
          const clientOrigin = typeof window !== 'undefined' ? window.location.origin : '';
          const isClientHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
          let redirectUrl = data.redirectUrl || (clientOrigin + '/');
          let postbackUrl = data.postbackUrl || (clientOrigin + '/api/zerodha/postback');
          if (isClientHttps) {
            redirectUrl = redirectUrl.replace(/^http:\/\//i, 'https://');
            postbackUrl = postbackUrl.replace(/^http:\/\//i, 'https://');
          }
          setServerInfo({
            publicIp: data.publicIp || 'UNAVAILABLE',
            ipv4: data.ipv4 || '',
            ipv6: data.ipv6 || '',
            subnetHint: data.subnetHint || '',
            redirectUrl,
            postbackUrl
          });
        }
      })
      .catch(err => {
        console.warn('Could not fetch server info:', err);
      });

    // Run initial health ping if connected
    if (creds.isConnected && creds.apiKey && creds.accessToken) {
      handleTestSessionPing();
    }
  }, [creds.isConnected]);

  const copyToClipboard = (text: string, fieldName: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    setStatusMessage({ text: `${fieldName} copied to clipboard!`, isError: false });
    setTimeout(() => setCopiedField(null), 2500);
  };

  const handleSaveCredentialsInBrowser = () => {
    const key = (creds.apiKey || '').trim();
    const secret = (creds.apiSecret || '').trim();
    const token = (creds.accessToken || '').trim();

    if (!key) {
      setStatusMessage({ text: 'Please enter a valid Zerodha API Key before saving.', isError: true });
      return;
    }

    localStorage.setItem('zerodha_api_key', key);
    sessionStorage.setItem('zerodha_api_secret', secret);
    if (token) {
      sessionStorage.setItem('zerodha_access_token', token);
      localStorage.setItem('zerodha_is_connected', 'true');
    }

    onUpdateCreds({
      ...creds,
      apiKey: key,
      apiSecret: secret,
      accessToken: token,
      isConnected: Boolean(key && token)
    });

    setStatusMessage({
      text: '✓ Zerodha API credentials successfully saved in browser local storage!',
      isError: false
    });
    triggerFeedback('Saved Zerodha API Key, Secret & Access Token.');

    if (key && token) {
      setTimeout(() => {
        handleTestSessionPing();
      }, 300);
    }
  };

  // Manual Request Token Exchange Handler
  const [manualRequestToken, setManualRequestToken] = useState(creds.requestToken || '');
  const [isExchangingToken, setIsExchangingToken] = useState(false);

  useEffect(() => {
    if (creds.requestToken) {
      setManualRequestToken(creds.requestToken);
      if (!creds.apiSecret) {
        setShowSettings(true);
      }
    }
  }, [creds.requestToken, creds.apiSecret]);

  const handleExchangeManualToken = async () => {
    const key = (creds.apiKey || localStorage.getItem('zerodha_api_key') || '').trim();
    const secret = (creds.apiSecret || sessionStorage.getItem('zerodha_api_secret') || '').trim();
    const reqTok = (manualRequestToken || creds.requestToken || '').trim();

    if (!key) {
      setStatusMessage({ text: 'API Key is required to exchange request token. Please enter it below.', isError: true });
      setShowSettings(true);
      return;
    }
    if (!secret) {
      setStatusMessage({ text: 'API Secret is required to generate the sha256 checksum. Please enter your API Secret below.', isError: true });
      setShowSettings(true);
      return;
    }
    if (!reqTok) {
      setStatusMessage({ text: 'Please enter or paste the request_token received from Zerodha Kite login.', isError: true });
      return;
    }

    setIsExchangingToken(true);
    setStatusMessage(null);
    triggerFeedback('Exchanging request token with Zerodha Kite Connect API...');

    try {
      const res = await fetch('/api/zerodha/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
        body: JSON.stringify({
          apiKey: key,
          apiSecret: secret,
          requestToken: reqTok
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMessage({
          text: `⚠️ Authentication failed (HTTP ${res.status}): ${data.message || res.statusText}`,
          isError: true
        });
        return;
      }

      if (data.success && data.accessToken) {
        localStorage.setItem('zerodha_api_key', key);
        sessionStorage.setItem('zerodha_api_secret', secret);
        sessionStorage.setItem('zerodha_access_token', data.accessToken);
        localStorage.setItem('zerodha_user_id', data.userLoginId || 'TRADER');
        localStorage.setItem('zerodha_is_connected', 'true');

        onUpdateCreds({
          apiKey: key,
          apiSecret: secret,
          requestToken: '',
          accessToken: data.accessToken,
          userLoginId: data.userLoginId,
          brokerageAccount: data.brokerageAccount || 'ZERODHA_KITE_LIVE',
          simulatedPingMs: Number(data.latencyMs) || 0,
          isConnected: true
        });

        setStatusMessage({
          text: `✓ Successfully authenticated! Logged in as ${data.userName || data.userLoginId}`,
          isError: false
        });
        triggerFeedback(`Authenticated with Zerodha as ${data.userName || data.userLoginId}`);
        setManualRequestToken('');
      } else {
        setStatusMessage({
          text: `⚠️ Token exchange failed: ${data.message || 'Invalid API Secret or Request Token'}`,
          isError: true
        });
      }
    } catch (err: any) {
      setStatusMessage({
        text: `Exchange error: ${err.message || 'Gateway unreachable'}`,
        isError: true
      });
    } finally {
      setIsExchangingToken(false);
    }
  };

  const handleLaunchKiteLogin = () => {
    triggerFeedback('Opening Zerodha Kite login authorization window...');
    const key = (creds.apiKey || localStorage.getItem('zerodha_api_key') || '').trim();
    if (!key) {
      setStatusMessage({
        text: 'Please enter your Zerodha API Key from developers.kite.trade below first.',
        isError: true
      });
      setShowSettings(true);
      return;
    }

    localStorage.setItem('zerodha_api_key', key);
    const secret = (creds.apiSecret || sessionStorage.getItem('zerodha_api_secret') || '').trim();
    if (secret) {
      sessionStorage.setItem('zerodha_api_secret', secret);
    }

    const kiteUrl = `https://kite.trade/connect/login?v=3&api_key=${encodeURIComponent(key)}`;
    window.location.href = kiteUrl;
  };

  return (
    <div className="bg-[#111827] border border-[#1F2937] p-4 rounded-sm font-mono text-xs text-[#D1D5DB]">
      {/* Top Bar Status Summary */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div className="flex items-center space-x-3">
          <div
            className={`w-9 h-9 rounded flex items-center justify-center ${
              creds.isConnected ? 'bg-emerald-500/20 text-emerald-400 ring-1 ring-emerald-500/50' : 'bg-red-500/20 text-red-400'
            }`}
          >
            {creds.isConnected ? <ShieldCheck className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
          </div>

          <div>
            <div className="flex items-center space-x-2">
              <span className="font-bold text-white text-sm uppercase tracking-wider">Zerodha Kite Terminal</span>
              {creds.isConnected ? (
                <span className="px-2.5 py-0.5 rounded text-[11px] font-extrabold bg-emerald-500/20 text-emerald-400 border border-emerald-500/50 shadow-sm flex items-center space-x-1.5 animate-pulse">
                  <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                  <span>LOGGED IN AS: {creds.userLoginId || 'ACTIVE USER'}</span>
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-400 border border-red-500/40">
                  DISCONNECTED (LOGIN REQUIRED)
                </span>
              )}
            </div>
            <p className="text-[10px] text-gray-400 mt-0.5">
              {creds.isConnected
                ? `Zerodha Session Verified • User ID: ${creds.userLoginId || 'Active'} • 1-Click Order Execution Active`
                : 'Enter your custom Zerodha API Key & Secret once below to enable 1-click live execution'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center space-x-2 w-full sm:w-auto justify-end gap-y-2">
          {/* Live Ping & Expiry Health Check Button */}
          {creds.isConnected && (
            <button
              onClick={handleTestSessionPing}
              disabled={isPinging}
              className="bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/40 px-3 py-1.5 rounded text-xs font-bold flex items-center space-x-1.5 transition-all active:scale-95"
              title="Ping Zerodha Kite API to check token validity and live latency"
            >
              <Activity className={`w-3.5 h-3.5 ${isPinging ? 'animate-spin text-blue-400' : 'text-blue-400'}`} />
              <span>{isPinging ? 'PINGING...' : 'PING KITE SESSION'}</span>
            </button>
          )}

          <button
            onClick={handleLaunchKiteLogin}
            className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-3 py-1.5 rounded text-xs flex items-center space-x-1.5 shadow-sm transition-all border border-emerald-400/40 active:scale-95"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>{creds.isConnected ? 'RE-AUTHENTICATE KITE' : 'LOG IN WITH ZERODHA KITE'}</span>
          </button>

          {creds.isConnected && onDisconnect && (
            <button
              onClick={() => {
                triggerFeedback('Disconnected Zerodha session.');
                onDisconnect();
              }}
              className="bg-red-500/20 hover:bg-red-500/30 text-red-400 border border-red-500/40 px-3 py-1.5 rounded font-bold text-xs"
            >
              DISCONNECT
            </button>
          )}

          <button
            onClick={() => {
              const next = !showSettings;
              setShowSettings(next);
              triggerFeedback(next ? 'Opened Zerodha API settings panel' : 'Closed Zerodha API settings panel');
            }}
            className="bg-[#1F2937] hover:bg-[#374151] text-gray-300 px-2.5 py-1.5 rounded flex items-center space-x-1 border border-gray-700"
            title="Toggle API Credentials & Developer Info"
          >
            <Key className="w-3.5 h-3.5 text-blue-400" />
            <span className="hidden sm:inline text-[11px] font-bold">API KEYS & IP CONFIG</span>
            {showSettings ? <ChevronUp className="w-4 h-4 ml-1" /> : <ChevronDown className="w-4 h-4 ml-1" />}
          </button>
        </div>
      </div>

      {/* Kite Session Health & Token Expiry Badge Bar */}
      {creds.isConnected && (
        <details className="mt-3 border-t border-[#1F2937]/80 text-[11px] bg-[#0A0B0E]/60 p-2.5 rounded">
          <summary className="cursor-pointer text-slate-300">Broker session diagnostics</summary>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center space-x-1.5">
              <Clock className="w-3.5 h-3.5 text-amber-400" />
              <span className="text-gray-400">Token Expiry:</span>
              <span className="text-amber-300 font-bold">06:00 AM IST (Daily Zerodha Cycle)</span>
            </div>
            <div className="flex items-center space-x-1.5">
              <Activity className="w-3.5 h-3.5 text-emerald-400" />
              <span className="text-gray-400">API Roundtrip:</span>
              <span className="text-emerald-400 font-bold">{sessionHealth?.latencyMs ? `${sessionHealth.latencyMs}ms` : 'Not measured'}</span>
            </div>
            <div className="flex items-center space-x-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-400" />
              <span className="text-gray-400">Session Protocol:</span>
              <span className="text-blue-300 font-bold">Zerodha Connect v3</span>
            </div>
          </div>

          <div className="text-[10px] text-gray-400">
            {sessionHealth?.userName ? `Verified Account: ${sessionHealth.userName} (${sessionHealth.userId})` : 'Session confirmation pending'}
          </div>
        </details>
      )}

      {/* Expandable API Credentials & Zerodha Developer Setup Form */}
      {showSettings && (
        <div className="mt-4 pt-4 border-t border-[#1F2937] space-y-4 animate-in fade-in duration-200">
          
          {/* Section 1: User API Key & Secret Settings */}
          <div className="bg-[#0A0B0E] p-3.5 rounded border border-[#1F2937] space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-white text-xs uppercase flex items-center space-x-2">
                <Key className="w-4 h-4 text-blue-400" />
                <span>Your Zerodha API Credentials (Saved Privately in Browser Storage)</span>
              </span>
              <a
                href="https://developers.kite.trade"
                target="_blank"
                rel="noreferrer"
                className="text-[10px] text-blue-400 hover:underline flex items-center space-x-1 font-bold"
              >
                <span>developers.kite.trade</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="text-gray-400 text-[10px] block mb-1 uppercase font-bold flex items-center justify-between">
                  <span>API Key (app_key)</span>
                  {creds.apiKey ? <span className="text-emerald-400 text-[9px] font-extrabold">✓ Configured</span> : <span className="text-red-400 text-[9px]">Required</span>}
                </label>
                <input
                  type="text"
                  value={creds.apiKey}
                  onChange={(e) => {
                    const val = e.target.value;
                    onUpdateCreds({ ...creds, apiKey: val });
                    localStorage.setItem('zerodha_api_key', val);
                  }}
                  placeholder="e.g. 7x09q144z4v32r0y"
                  className="w-full bg-[#111827] border border-[#1F2937] text-white px-3 py-2 rounded focus:outline-none focus:border-blue-500 font-bold text-xs"
                />
              </div>

              <div>
                <label className="text-gray-400 text-[10px] block mb-1 uppercase font-bold flex items-center justify-between">
                  <span>API Secret (app_secret)</span>
                  {creds.apiSecret ? <span className="text-emerald-400 text-[9px] font-extrabold">✓ Configured</span> : <span className="text-amber-400 text-[9px]">Required for 1-Click Login</span>}
                </label>
                <input
                  type="password"
                  value={creds.apiSecret}
                  onChange={(e) => {
                    const val = e.target.value;
                    onUpdateCreds({ ...creds, apiSecret: val });
                    sessionStorage.setItem('zerodha_api_secret', val);
                  }}
                  placeholder="e.g. your_api_secret_hash"
                  className="w-full bg-[#111827] border border-[#1F2937] text-white px-3 py-2 rounded focus:outline-none focus:border-blue-500 font-bold text-xs"
                />
              </div>
            </div>

            {/* 1-Click Login Action Bar */}
            <div className="bg-[#111827] p-3 rounded border border-emerald-500/30 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <span className="text-[11px] text-emerald-300 font-bold flex items-center space-x-1.5">
                  <Zap className="w-3.5 h-3.5 text-amber-400" />
                  <span>1-Click Daily Authentication:</span>
                </span>
                <p className="text-[10px] text-gray-400">
                  Click below to log in on Zerodha. The terminal will automatically capture your daily access token and turn green.
                </p>
              </div>

              <button
                onClick={handleLaunchKiteLogin}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded flex items-center justify-center space-x-1.5 shadow transition-all shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{creds.isConnected ? 'RE-AUTHENTICATE KITE' : 'LOG IN WITH ZERODHA KITE'}</span>
              </button>
            </div>

            {/* Collapsible Advanced Developer Section */}
            <details className="group text-xs text-gray-400 pt-1">
              <summary className="cursor-pointer text-[10.5px] text-blue-400 hover:text-blue-300 font-bold uppercase select-none flex items-center space-x-1">
                <span>▶ Advanced Developer Options (Manual Token Entry / Exchange)</span>
              </summary>
              <div className="mt-2.5 p-3 rounded bg-[#111827] border border-gray-800 space-y-3">
                <div>
                  <label className="text-gray-400 text-[10px] block mb-1 uppercase font-bold flex items-center justify-between">
                    <span>Manual Daily Access Token (Optional):</span>
                    {creds.accessToken ? <span className="text-emerald-400 text-[9px] font-extrabold">Active</span> : null}
                  </label>
                  <input
                    type="password"
                    value={creds.accessToken || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      onUpdateCreds({ ...creds, accessToken: val, isConnected: Boolean(creds.apiKey && val) });
                      sessionStorage.setItem('zerodha_access_token', val);
                      localStorage.setItem('zerodha_is_connected', val ? 'true' : 'false');
                    }}
                    placeholder="Paste access_token if generating outside browser"
                    className="w-full bg-[#050608] border border-[#1F2937] text-white px-3 py-1.5 rounded focus:outline-none focus:border-blue-500 font-bold text-xs"
                  />
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
                  <div className="flex-1 flex items-center space-x-2">
                    <span className="text-[10px] text-gray-400 font-bold uppercase shrink-0">Exchange request_token:</span>
                    <input
                      type="text"
                      value={manualRequestToken}
                      onChange={(e) => setManualRequestToken(e.target.value)}
                      placeholder="Paste request_token from URL"
                      className="w-full bg-[#050608] border border-gray-700 text-white px-2 py-1 rounded text-xs focus:outline-none focus:border-blue-400"
                    />
                  </div>
                  <button
                    onClick={handleExchangeManualToken}
                    disabled={isExchangingToken || !manualRequestToken.trim()}
                    className="px-3 py-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-bold rounded flex items-center justify-center space-x-1.5 shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isExchangingToken ? 'animate-spin' : ''}`} />
                    <span>{isExchangingToken ? 'EXCHANGING...' : 'EXCHANGE'}</span>
                  </button>
                </div>
              </div>
            </details>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[10px] text-gray-500">
                Tip: You can either click <strong>"LOG IN WITH ZERODHA KITE"</strong> above, or paste your <strong>access_token</strong> directly from your Kite script/dashboard.
              </span>
              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => {
                    const beforeKB = getLocalStorageUsageKB();
                    const result = performManualStoragePrune();
                    setStatusMessage({
                      text: `✓ Storage pruned successfully: freed ${result.freedKB} KB (${result.itemsPruned} items cleaned). Usage: ${beforeKB} KB → ${getLocalStorageUsageKB()} KB. Credentials preserved.`,
                      isError: false
                    });
                    triggerFeedback(`Pruned ${result.freedKB} KB of disposable storage cache.`);
                  }}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30 text-xs font-bold rounded flex items-center space-x-1.5 transition-all"
                  title="Prunes disposable logs, replay records, and historical caches while keeping API keys and login tokens intact"
                >
                  <HardDrive className="w-3.5 h-3.5 text-cyan-400" />
                  <span>PRUNE STORAGE ({getLocalStorageUsageKB()} KB)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    localStorage.removeItem('zerodha_api_key');
                    sessionStorage.removeItem('zerodha_api_secret');
                    sessionStorage.removeItem('zerodha_access_token');
                    localStorage.removeItem('zerodha_user_id');
                    localStorage.removeItem('zerodha_is_connected');
                    onUpdateCreds({
                      apiKey: '',
                      apiSecret: '',
                      requestToken: '',
                      accessToken: '',
                      userLoginId: '',
                      brokerageAccount: '',
                      simulatedPingMs: 0,
                      isConnected: false
                    });
                    setStatusMessage({
                      text: '✓ All Zerodha credentials and sessions cleared from browser.',
                      isError: false
                    });
                    triggerFeedback('Cleared Zerodha API credentials & logged out.');
                    if (onDisconnect) onDisconnect();
                  }}
                  className="px-3 py-1.5 bg-rose-950/60 hover:bg-rose-900/80 text-rose-300 border border-rose-500/40 text-xs font-bold rounded flex items-center space-x-1.5 transition-all"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>CLEAR & LOGOUT</span>
                </button>
                <button
                  onClick={handleSaveCredentialsInBrowser}
                  className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded flex items-center space-x-1.5 shadow transition-all"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>SAVE CREDENTIALS IN BROWSER</span>
                </button>
              </div>
            </div>
          </div>

          {/* Section 2: Server Outbound IP & Redirect/Postback URL Configuration */}
          <div className="bg-[#0A0B0E] p-3.5 rounded border border-[#1F2937] space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-amber-400 text-xs uppercase flex items-center space-x-2">
                <Server className="w-4 h-4 text-amber-400" />
                <span>Zerodha Kite Developer App Configuration (IP & URLs to Paste)</span>
              </span>
              <span className="text-[10px] text-gray-400">Copy & paste these into developers.kite.trade app settings</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              {/* IPv6 Address (Primary) */}
              <div className="bg-[#111827] p-2.5 rounded border border-[#1F2937]">
                <label className="text-gray-400 text-[10px] block mb-1 uppercase font-bold flex items-center justify-between">
                  <span>Server IPv6</span>
                  <span className="text-[9px] text-amber-400 font-normal">Primary Egress</span>
                </label>
                <div className="flex items-center space-x-1.5">
                  <input
                    type="text"
                    readOnly
                    value={serverInfo.ipv6 || serverInfo.publicIp}
                    className="w-full bg-[#050608] border border-[#1F2937] text-amber-300 font-bold px-2 py-1.5 rounded text-[11px] select-all truncate"
                  />
                  <button
                    onClick={() => copyToClipboard(serverInfo.ipv6 || serverInfo.publicIp, 'Server IPv6')}
                    className="px-2 py-1.5 bg-[#1F2937] hover:bg-[#374151] text-white text-[10px] font-bold rounded flex items-center space-x-1 shrink-0"
                    title="Copy IPv6 to Clipboard"
                  >
                    {copiedField === 'Server IPv6' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>COPY</span>
                  </button>
                </div>
              </div>

              {/* IPv4 Address */}
              <div className="bg-[#111827] p-2.5 rounded border border-[#1F2937]">
                <label className="text-gray-400 text-[10px] block mb-1 uppercase font-bold flex items-center justify-between">
                  <span>Server IPv4</span>
                  <span className="text-[9px] text-amber-400 font-normal">Secondary</span>
                </label>
                <div className="flex items-center space-x-1.5">
                  <input
                    type="text"
                    readOnly
                    value={serverInfo.ipv4}
                    className="w-full bg-[#050608] border border-[#1F2937] text-amber-300 font-bold px-2 py-1.5 rounded text-[11px] select-all truncate"
                  />
                  <button
                    onClick={() => copyToClipboard(serverInfo.ipv4, 'Server IPv4')}
                    className="px-2 py-1.5 bg-[#1F2937] hover:bg-[#374151] text-white text-[10px] font-bold rounded flex items-center space-x-1 shrink-0"
                    title="Copy IPv4 to Clipboard"
                  >
                    {copiedField === 'Server IPv4' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>COPY</span>
                  </button>
                </div>
              </div>

              {/* Redirect URL */}
              <div className="bg-[#111827] p-2.5 rounded border border-[#1F2937]">
                <label className="text-gray-400 text-[10px] block mb-1 uppercase font-bold flex items-center justify-between">
                  <span>Redirect URL</span>
                  <span className="text-[9px] text-emerald-400 font-normal">Kite Auth</span>
                </label>
                <div className="flex items-center space-x-1.5">
                  <input
                    type="text"
                    readOnly
                    value={serverInfo.redirectUrl}
                    className="w-full bg-[#050608] border border-[#1F2937] text-emerald-400 font-bold px-2 py-1.5 rounded text-[11px] select-all truncate"
                  />
                  <button
                    onClick={() => copyToClipboard(serverInfo.redirectUrl, 'Redirect URL')}
                    className="px-2 py-1.5 bg-[#1F2937] hover:bg-[#374151] text-white text-[10px] font-bold rounded flex items-center space-x-1 shrink-0"
                    title="Copy Redirect URL to Clipboard"
                  >
                    {copiedField === 'Redirect URL' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>COPY</span>
                  </button>
                </div>
              </div>

              {/* Postback URL */}
              <div className="bg-[#111827] p-2.5 rounded border border-[#1F2937]">
                <label className="text-gray-400 text-[10px] block mb-1 uppercase font-bold flex items-center justify-between">
                  <span>Postback URL</span>
                  <span className="text-[9px] text-blue-400 font-normal">Webhooks</span>
                </label>
                <div className="flex items-center space-x-1.5">
                  <input
                    type="text"
                    readOnly
                    value={serverInfo.postbackUrl}
                    className="w-full bg-[#050608] border border-[#1F2937] text-blue-400 font-bold px-2 py-1.5 rounded text-[11px] select-all truncate"
                  />
                  <button
                    onClick={() => copyToClipboard(serverInfo.postbackUrl, 'Postback URL')}
                    className="px-2 py-1.5 bg-[#1F2937] hover:bg-[#374151] text-white text-[10px] font-bold rounded flex items-center space-x-1 shrink-0"
                    title="Copy Postback URL to Clipboard"
                  >
                    {copiedField === 'Postback URL' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>COPY</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="bg-[#111827] p-2.5 rounded border border-gray-800 text-[11px] text-gray-300 space-y-1.5">
              <div className="flex items-center space-x-2 text-amber-300 font-bold">
                <span>📌 Important Note on Zerodha Developer IP Whitelists:</span>
              </div>
              <p className="text-gray-400 leading-relaxed">
                • <strong>Daily Edit Limits:</strong> Zerodha restricts changing whitelisted IPs repeatedly in one day (allowing only 3–5 changes per 24h) for security.
              </p>
              <p className="text-gray-400 leading-relaxed">
                • <strong>Current Status:</strong> Use the detected IPv4 shown above and the session ping result. A previous successful order does not prove that a changing Cloud Run egress IP is still accepted.
              </p>
              <p className="text-gray-400 leading-relaxed">
                • <strong>Instant Health Check:</strong> Click the <span className="text-emerald-400 font-bold">"TEST SESSION / PING"</span> button above at any time. If Kite responds with your username and latency, your IP is 100% accepted.
              </p>
            </div>
          </div>

          {statusMessage && (
            <div
              className={`p-2.5 rounded text-xs font-bold border flex items-center justify-between ${
                statusMessage.isError ? 'bg-red-500/10 border-red-500/40 text-red-400' : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400'
              }`}
            >
              <span>{statusMessage.text}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
