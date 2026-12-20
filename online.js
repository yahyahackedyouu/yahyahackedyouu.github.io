/* Neon Purge online layer: Supabase auth, cloud saves, leaderboard and ranked matchmaking. */
(() => {
  'use strict';

  const SUPABASE_URL = 'https://srnbywdiifuushmokhjl.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_iFxwpy3S5WejbAMxixlKMw_HHYGr7xK';

  let client = null;
  let currentUser = null;
  let currentProfile = null;
  const listeners = new Set();

  function getClient() {
    if (client) return client;
    if (!window.supabase || !window.supabase.createClient) return null;
    try {
      client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
      });
    } catch (err) {
      client = null;
    }
    return client;
  }

  function snapshot() {
    return {
      available: !!getClient(),
      user: currentUser ? { id: currentUser.id, email: currentUser.email || '' } : null,
      profile: currentProfile ? { ...currentProfile } : null,
    };
  }

  function emit() {
    const state = snapshot();
    for (const fn of listeners) {
      try { fn(state); } catch (err) { /* ignore listener errors */ }
    }
  }

  function cleanError(err, fallback) {
    const raw = (err && (err.message || err.error_description || err.msg)) || fallback || 'Request failed';
    const text = String(raw);
    if (/Invalid login credentials/i.test(text)) return 'Email or password is incorrect.';
    if (/User already registered/i.test(text)) return 'That email already has an account. Sign in instead.';
    if (/Password should be at least/i.test(text)) return 'Password must be at least 6 characters.';
    if (/Unable to validate email address|invalid format/i.test(text)) return 'Enter a valid email address.';
    if (/Failed to fetch|NetworkError|Load failed/i.test(text)) return 'Could not reach the online server. Check your connection.';
    if (/duplicate key|pilot_key/i.test(text)) return 'That pilot name is already taken.';
    return text;
  }

  async function rpc(name, args) {
    const c = getClient();
    if (!c) throw new Error('Online services are unavailable right now.');
    try {
      const { data, error } = await c.rpc(name, args || {});
      if (error) throw error;
      return data;
    } catch (err) {
      throw new Error(cleanError(err));
    }
  }

  async function refreshProfile() {
    const c = getClient();
    if (!c || !currentUser) {
      currentProfile = null;
      return null;
    }
    const { data: sessionData } = await c.auth.getSession();
    if (!sessionData || !sessionData.session) {
      currentUser = null;
      currentProfile = null;
      return null;
    }
    currentUser = sessionData.session.user;
    const profile = await rpc('get_my_profile');
    currentProfile = profile || null;
    return currentProfile;
  }

  async function init() {
    const c = getClient();
    if (!c) {
      emit();
      return snapshot();
    }
    try {
      const { data } = await c.auth.getSession();
      currentUser = data && data.session ? data.session.user : null;
      if (currentUser) {
        try {
          currentProfile = (await rpc('get_my_profile')) || null;
        } catch (err) {
          currentProfile = null;
        }
      }
    } catch (err) {
      currentUser = null;
      currentProfile = null;
    }
    c.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        currentUser = null;
        currentProfile = null;
        emit();
      }
    });
    emit();
    return snapshot();
  }

  async function checkPilotName(name) {
    const ok = await rpc('check_pilot_name', { p_name: name });
    return !!ok;
  }

  async function signUp(email, password, pilotName, save, frame) {
    const c = getClient();
    if (!c) throw new Error('Online services are unavailable right now.');
    const available = await checkPilotName(pilotName);
    if (!available) throw new Error('That pilot name is already taken or has invalid characters.');
    let data;
    try {
      const res = await c.auth.signUp({ email, password });
      if (res.error) throw res.error;
      data = res.data;
    } catch (err) {
      throw new Error(cleanError(err));
    }
    if (!data || !data.session || !data.session.user) {
      throw new Error('Sign up succeeded, but email confirmation is still on. Please confirm your email and sign in.');
    }
    currentUser = data.session.user;
    try {
      const profile = await rpc('create_profile', {
        p_pilot_name: pilotName,
        p_save: save || {},
        p_frame: frame || 'vanguard',
      });
      currentProfile = profile;
      emit();
      return profile;
    } catch (err) {
      try { await c.auth.signOut(); } catch (e) { /* ignore */ }
      currentUser = null;
      currentProfile = null;
      emit();
      throw err;
    }
  }

  async function signIn(email, password) {
    const c = getClient();
    if (!c) throw new Error('Online services are unavailable right now.');
    try {
      const { data, error } = await c.auth.signInWithPassword({ email, password });
      if (error) throw error;
      currentUser = data.user;
      currentProfile = (await rpc('get_my_profile')) || null;
      emit();
      return { profile: currentProfile, needsProfile: !currentProfile };
    } catch (err) {
      throw new Error(cleanError(err));
    }
  }

  async function createProfile(pilotName, save, frame) {
    const profile = await rpc('create_profile', {
      p_pilot_name: pilotName,
      p_save: save || {},
      p_frame: frame || 'vanguard',
    });
    currentProfile = profile;
    emit();
    return profile;
  }

  async function signOut() {
    const c = getClient();
    if (c) {
      try { await c.auth.signOut(); } catch (err) { /* ignore */ }
    }
    currentUser = null;
    currentProfile = null;
    emit();
  }

  async function syncProfile(save, frame) {
    if (!currentUser) return null;
    const profile = await rpc('sync_profile', { p_save: save, p_frame: frame || 'vanguard' });
    currentProfile = profile;
    emit();
    return profile;
  }

  async function getLeaderboard(sort) {
    const rows = await rpc('get_leaderboard', { p_sort: sort === 'rating' ? 'rating' : 'power' });
    return Array.isArray(rows) ? rows : [];
  }

  async function findMatch(rating) {
    const data = await rpc('find_ranked_match', { p_rating: Math.round(rating || 1000) });
    return data || null;
  }

  async function finishDuel(opponentId, stake, won) {
    const result = await rpc('finish_ranked_match', {
      p_opponent_id: opponentId,
      p_stake: stake,
      p_won: !!won,
    });
    if (currentProfile && result) {
      currentProfile.rating = result.rating;
      currentProfile.credits = result.credits;
      currentProfile.wins = result.wins;
      currentProfile.losses = result.losses;
      emit();
    }
    return result;
  }

  window.NeonOnline = {
    init,
    state: snapshot,
    getClient,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    checkPilotName,
    signUp,
    signIn,
    signOut,
    createProfile,
    refreshProfile,
    syncProfile,
    getLeaderboard,
    findMatch,
    finishDuel,
    rpc,
    cleanError,
  };
})();
