// Draft board operations share the signed-in HQ client. Keep these helpers
// private so loading the account client cannot shadow draft board methods.
(function () {
'use strict';

function getSupabaseClient() {
  if (window.App?.AccountSession?.isCurrent?.() === false) return null;
  return window.OD?.getClient?.() || null;
}

// ---------------------------------------------------------------------------
// Draft Board — save / load
// ---------------------------------------------------------------------------

/**
 * Save (upsert) a draft board to Supabase.
 *
 * @param {object} opts
 * @param {object}  opts.picks            - draftPicks state object  { "1.01": playerId, … }
 * @param {string}  [opts.sleeperDraftId] - Sleeper draft_id (null for custom boards)
 * @param {string}  [opts.sleeperUsername]
 * @param {string}  [opts.leagueId]
 * @param {string}  [opts.draftYear]
 * @param {string}  [opts.boardName]      - optional user label
 * @param {number}  [opts.numTeams=16]
 * @param {number}  [opts.numRounds=7]
 * @param {string}  [opts.draftType='linear']
 * @returns {Promise<{ data: object|null, error: object|null }>}
 */
async function saveDraftBoard({
  picks,
  sleeperDraftId = null,
  sleeperUsername = null,
  leagueId = null,
  draftYear = null,
  boardName = null,
  numTeams = 16,
  numRounds = 7,
  draftType = 'linear',
}) {
  const client = getSupabaseClient();
  if (!client) return { data: null, error: new Error('Supabase not configured') };

  if (Object.values(picks || {}).some(pick => pick?.isMock)) {
    return { data:null, error:new Error('Mock drafts are private previews.') };
  }
  const row = {
    sleeper_draft_id: sleeperDraftId,
    sleeper_username: sleeperUsername,
    league_id:        leagueId,
    draft_year:       draftYear,
    board_name:       boardName,
    picks,
    num_teams:        numTeams,
    num_rounds:       numRounds,
    draft_type:       draftType,
    updated_at:       new Date().toISOString(),
  };

  // Upsert: if a row with this sleeper_draft_id already exists, update it.
  // For custom (non-Sleeper) boards where sleeper_draft_id is null, always insert.
  if (sleeperDraftId) {
    const { data, error } = await client
      .from('draft_boards')
      .upsert(row, { onConflict: 'sleeper_draft_id' })
      .select()
      .single();
    return { data, error };
  } else {
    const { data, error } = await client
      .from('draft_boards')
      .insert(row)
      .select()
      .single();
    return { data, error };
  }
}

/**
 * Load a draft board by Sleeper draft_id.
 *
 * @param {string} sleeperDraftId
 * @returns {Promise<{ data: object|null, error: object|null }>}
 */
async function loadDraftBoardBySleeperDraftId(sleeperDraftId) {
  const client = getSupabaseClient();
  if (!client) return { data: null, error: new Error('Supabase not configured') };

  const { data, error } = await client
    .from('draft_boards')
    .select('*')
    .eq('sleeper_draft_id', sleeperDraftId)
    .maybeSingle();

  return { data: realBoard(data), error };
}

// Older autosaves could include a simulation. Keep real picks available
// without exposing private mock explanations or rewriting the stored row.
function realBoard(board) {
  if (!board?.picks) return board;
  const real = Object.entries(board.picks).filter(([, pick]) => !pick?.isMock);
  return { ...board, picks:Object.fromEntries(real) };
}

/**
 * Load all draft boards saved by a Sleeper username.
 *
 * @param {string} sleeperUsername
 * @returns {Promise<{ data: object[]|null, error: object|null }>}
 */
async function loadDraftBoardsByUsername(sleeperUsername) {
  const client = getSupabaseClient();
  if (!client) return { data: null, error: new Error('Supabase not configured') };

  const { data, error } = await client
    .from('draft_boards')
    .select('*')
    .eq('sleeper_username', sleeperUsername)
    .order('updated_at', { ascending: false });

  return { data: Array.isArray(data) ? data.map(realBoard) : data, error };
}

/**
 * Delete a saved draft board by its UUID.
 *
 * @param {string} id - UUID primary key
 * @returns {Promise<{ error: object|null }>}
 */
async function deleteDraftBoard(id) {
  const client = getSupabaseClient();
  if (!client) return { error: new Error('Supabase not configured') };

  const { error } = await client
    .from('draft_boards')
    .delete()
    .eq('id', id);

  return { error };
}

// ---------------------------------------------------------------------------
// Mock Draft Prospects
// ---------------------------------------------------------------------------

/**
 * Fetch all mock draft prospects, ordered by rank.
 *
 * @param {object} [opts]
 * @param {string} [opts.position] - optional position filter (e.g. 'QB')
 * @returns {Promise<{ data: object[]|null, error: object|null }>}
 */
async function getMockDraftProspects({ position } = {}) {
  const client = getSupabaseClient();
  if (!client) return { data: null, error: new Error('Supabase not configured') };

  let query = client
    .from('mock_draft_prospects')
    .select('id, rank, player_name, position, college')
    .order('rank', { ascending: true });

  if (position) {
    query = query.eq('position', position);
  }

  const { data, error } = await query;
  return { data, error };
}

// ---------------------------------------------------------------------------
// Read manual profiles under the same account and league as Trade Builder.
// Never return the previous profile after a different session takes over.
async function preloadDNAFromSupabase(league) {
  const id = league?.league_id || league?.id;
  const key = window.OD?.leagueNoteKey?.('dna', id, league);
  if (!key) return {};
  const map = await window.OD.loadDNA(id, league);
  return key === window.OD.leagueNoteKey('dna', id, league) ? map || {} : {};
}

// ---------------------------------------------------------------------------
// Exports (attached to window for use from inline Babel/React scripts)
// ---------------------------------------------------------------------------

window.SupabaseDraftClient = {
  saveDraftBoard,
  loadDraftBoardBySleeperDraftId,
  loadDraftBoardsByUsername,
  deleteDraftBoard,
  getMockDraftProspects,
  preloadDNAFromSupabase,
};
})();
