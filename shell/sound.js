/**
 * Zero-asset WebAudio synthesized sound effects with clean suspend/close lifecycle.
 * Includes distinct synthesized timbres for Mahjong actions (draw, discard, chi, pong,
 * gang, reaction alert, win, lose, exhaustive draw).
 */

export const SOUND_PRESETS = Object.freeze({
  tap: [
    { freq: 520, endFreq: 380, duration: 0.045, type: 'sine', gain: 0.08, delay: 0 },
  ],
  // Bright, gentle two-tone chime when SillyTavern finishes a reply while arcade is open
  st_reply: [
    { freq: 659.25, duration: 0.09, type: 'sine', gain: 0.15, delay: 0 },
    { freq: 1318.5, duration: 0.06, type: 'sine', gain: 0.05, delay: 0 },
    { freq: 987.77, duration: 0.16, type: 'sine', gain: 0.16, delay: 0.095 },
    { freq: 1975.53, duration: 0.1, type: 'sine', gain: 0.045, delay: 0.095 },
  ],
  // Crisp two-layer Mahjong tile clack (wood body + porcelain click)
  tile: [
    { freq: 270, endFreq: 115, duration: 0.058, type: 'triangle', gain: 0.16, delay: 0 },
    { freq: 1160, endFreq: 640, duration: 0.022, type: 'sine', gain: 0.07, delay: 0 },
  ],
  mj_discard: [
    { freq: 270, endFreq: 115, duration: 0.058, type: 'triangle', gain: 0.16, delay: 0 },
    { freq: 1160, endFreq: 640, duration: 0.022, type: 'sine', gain: 0.07, delay: 0 },
  ],
  // Light, soft bamboo tap for drawing a tile
  mj_draw: [
    { freq: 720, endFreq: 480, duration: 0.032, type: 'sine', gain: 0.07, delay: 0 },
  ],
  // Light ascending two-note motif for Chi
  mj_chi: [
    { freq: 440, endFreq: 493.88, duration: 0.065, type: 'triangle', gain: 0.12, delay: 0 },
    { freq: 587.33, endFreq: 659.25, duration: 0.08, type: 'triangle', gain: 0.13, delay: 0.055 },
  ],
  // Firm resonant double hit for Pong
  mj_pong: [
    { freq: 329.63, endFreq: 293.66, duration: 0.075, type: 'triangle', gain: 0.16, delay: 0 },
    { freq: 493.88, endFreq: 523.25, duration: 0.095, type: 'triangle', gain: 0.15, delay: 0.045 },
  ],
  // Bold three-step rising chime + low punch for Gang (an/ming/bu)
  mj_gang: [
    { freq: 220, endFreq: 165, duration: 0.08, type: 'triangle', gain: 0.14, delay: 0 },
    { freq: 392, duration: 0.08, type: 'triangle', gain: 0.13, delay: 0 },
    { freq: 523.25, duration: 0.09, type: 'triangle', gain: 0.14, delay: 0.065 },
    { freq: 783.99, duration: 0.15, type: 'triangle', gain: 0.16, delay: 0.13 },
  ],
  // Clear attention ping when reaction window opens for player
  mj_alert: [
    { freq: 659.25, duration: 0.06, type: 'sine', gain: 0.11, delay: 0 },
    { freq: 880, duration: 0.085, type: 'sine', gain: 0.12, delay: 0.06 },
  ],
  // Festive pentatonic arpeggio for player Hu
  mj_hu: [
    { freq: 523.25, duration: 0.1, type: 'triangle', gain: 0.14, delay: 0 },
    { freq: 587.33, duration: 0.1, type: 'triangle', gain: 0.14, delay: 0.075 },
    { freq: 659.25, duration: 0.11, type: 'triangle', gain: 0.15, delay: 0.15 },
    { freq: 783.99, duration: 0.12, type: 'triangle', gain: 0.16, delay: 0.225 },
    { freq: 1046.5, duration: 0.22, type: 'triangle', gain: 0.16, delay: 0.305 },
  ],
  // Soft descending triad for opponent Hu
  mj_lose: [
    { freq: 392, endFreq: 349.23, duration: 0.11, type: 'sine', gain: 0.11, delay: 0 },
    { freq: 293.66, endFreq: 220, duration: 0.18, type: 'sine', gain: 0.12, delay: 0.1 },
  ],
  // Calm neutral cadence for exhaustive draw (荒庄流局)
  mj_draw_round: [
    { freq: 349.23, endFreq: 329.63, duration: 0.12, type: 'sine', gain: 0.1, delay: 0 },
    { freq: 261.63, duration: 0.18, type: 'sine', gain: 0.09, delay: 0.11 },
  ],
  // 2048: soft finger-slide swoosh
  g2048_slide: [
    { freq: 320, endFreq: 540, duration: 0.055, type: 'sine', gain: 0.06, delay: 0 },
  ],
  // 2048: bright two-tone merge confirmation
  g2048_merge: [
    { freq: 523.25, endFreq: 659.25, duration: 0.06, type: 'triangle', gain: 0.1, delay: 0 },
    { freq: 783.99, duration: 0.07, type: 'triangle', gain: 0.11, delay: 0.045 },
  ],
  // 2048: quick descending undo blip
  g2048_undo: [
    { freq: 540, endFreq: 360, duration: 0.07, type: 'sine', gain: 0.09, delay: 0 },
    { freq: 300, duration: 0.05, type: 'sine', gain: 0.07, delay: 0.06 },
  ],
  // 2048: festive ascending arpeggio when 2048 first appears
  g2048_win: [
    { freq: 523.25, duration: 0.09, type: 'triangle', gain: 0.14, delay: 0 },
    { freq: 659.25, duration: 0.09, type: 'triangle', gain: 0.14, delay: 0.07 },
    { freq: 783.99, duration: 0.1, type: 'triangle', gain: 0.15, delay: 0.14 },
    { freq: 1046.5, duration: 0.2, type: 'triangle', gain: 0.16, delay: 0.21 },
  ],
  // 2048: low descending cadence for a dead board
  g2048_lose: [
    { freq: 392, endFreq: 311.13, duration: 0.14, type: 'sine', gain: 0.11, delay: 0 },
    { freq: 233.08, endFreq: 174.61, duration: 0.22, type: 'sine', gain: 0.12, delay: 0.12 },
  ],
  // Minesweeper: soft sandy dig pop
  ms_reveal: [
    { freq: 430, endFreq: 260, duration: 0.05, type: 'triangle', gain: 0.08, delay: 0 },
    { freq: 760, endFreq: 520, duration: 0.025, type: 'sine', gain: 0.04, delay: 0.01 },
  ],
  // Minesweeper: compact flag peg tap
  ms_flag: [
    { freq: 640, endFreq: 420, duration: 0.045, type: 'square', gain: 0.055, delay: 0 },
    { freq: 320, duration: 0.05, type: 'triangle', gain: 0.09, delay: 0.025 },
  ],
  // Minesweeper: two-note confirm when a chord opens neighbours
  ms_chord: [
    { freq: 523.25, duration: 0.06, type: 'triangle', gain: 0.1, delay: 0 },
    { freq: 783.99, duration: 0.08, type: 'triangle', gain: 0.11, delay: 0.045 },
  ],
  // Minesweeper: bright clear-board arpeggio
  ms_win: [
    { freq: 523.25, duration: 0.09, type: 'triangle', gain: 0.13, delay: 0 },
    { freq: 659.25, duration: 0.09, type: 'triangle', gain: 0.13, delay: 0.07 },
    { freq: 783.99, duration: 0.1, type: 'triangle', gain: 0.14, delay: 0.14 },
    { freq: 1046.5, duration: 0.2, type: 'triangle', gain: 0.16, delay: 0.21 },
  ],
  // Minesweeper: low noise-like boom for a mine
  ms_boom: [
    { freq: 150, endFreq: 42, duration: 0.28, type: 'sawtooth', gain: 0.18, delay: 0 },
    { freq: 92, endFreq: 30, duration: 0.34, type: 'square', gain: 0.11, delay: 0.01 },
  ],
  // FreeCell: light card flick as a run lands
  fc_move: [
    { freq: 460, endFreq: 280, duration: 0.042, type: 'triangle', gain: 0.075, delay: 0 },
    { freq: 930, endFreq: 600, duration: 0.02, type: 'sine', gain: 0.035, delay: 0.012 },
  ],
  // FreeCell: bright two-note confirmation for foundation pickup
  fc_foundation: [
    { freq: 659.25, endFreq: 783.99, duration: 0.055, type: 'triangle', gain: 0.1, delay: 0 },
    { freq: 987.77, duration: 0.08, type: 'triangle', gain: 0.11, delay: 0.045 },
  ],
  // FreeCell: quick descending undo blip
  fc_undo: [
    { freq: 560, endFreq: 360, duration: 0.07, type: 'sine', gain: 0.09, delay: 0 },
    { freq: 280, duration: 0.05, type: 'sine', gain: 0.06, delay: 0.06 },
  ],
  // FreeCell: celebratory clear-the-table arpeggio
  fc_win: [
    { freq: 523.25, duration: 0.09, type: 'triangle', gain: 0.14, delay: 0 },
    { freq: 659.25, duration: 0.09, type: 'triangle', gain: 0.14, delay: 0.07 },
    { freq: 783.99, duration: 0.1, type: 'triangle', gain: 0.15, delay: 0.14 },
    { freq: 1046.5, duration: 0.2, type: 'triangle', gain: 0.16, delay: 0.21 },
  ],
  // FreeCell: soft low buzz for an illegal tap or manual move
  fc_invalid: [
    { freq: 196, endFreq: 155, duration: 0.075, type: 'square', gain: 0.055, delay: 0 },
    { freq: 146, endFreq: 118, duration: 0.09, type: 'triangle', gain: 0.075, delay: 0.055 },
  ],
  // Sudoku: warm, confident digit placement
  sd_place: [
    { freq: 660, endFreq: 520, duration: 0.045, type: 'triangle', gain: 0.1, delay: 0 },
    { freq: 990, endFreq: 880, duration: 0.03, type: 'sine', gain: 0.045, delay: 0.025 },
  ],
  // Sudoku: restrained low buzz for a rule-breaking digit
  sd_error: [
    { freq: 176, endFreq: 142, duration: 0.07, type: 'square', gain: 0.045, delay: 0 },
    { freq: 118, endFreq: 96, duration: 0.1, type: 'triangle', gain: 0.06, delay: 0.045 },
  ],
  // Sudoku: pencil tick while toggling a note
  sd_note: [
    { freq: 1240, endFreq: 1040, duration: 0.018, type: 'sine', gain: 0.04, delay: 0 },
    { freq: 1560, duration: 0.015, type: 'sine', gain: 0.03, delay: 0.018 },
  ],
  // Sudoku: soft eraser sweep
  sd_erase: [
    { freq: 720, endFreq: 420, duration: 0.05, type: 'sine', gain: 0.065, delay: 0 },
    { freq: 360, endFreq: 280, duration: 0.04, type: 'triangle', gain: 0.04, delay: 0.035 },
  ],
  // Sudoku: two-note hint chime
  sd_hint: [
    { freq: 587.33, duration: 0.06, type: 'triangle', gain: 0.075, delay: 0 },
    { freq: 880, duration: 0.1, type: 'triangle', gain: 0.1, delay: 0.06 },
  ],
  // Sudoku: clean pentatonic solve flourish
  sd_win: [
    { freq: 523.25, duration: 0.09, type: 'triangle', gain: 0.13, delay: 0 },
    { freq: 659.25, duration: 0.09, type: 'triangle', gain: 0.13, delay: 0.07 },
    { freq: 783.99, duration: 0.1, type: 'triangle', gain: 0.14, delay: 0.14 },
    { freq: 1046.5, duration: 0.2, type: 'triangle', gain: 0.15, delay: 0.21 },
  ],
  // Spider: light card flick as a run lands
  sp_move: [
    { freq: 470, endFreq: 290, duration: 0.042, type: 'triangle', gain: 0.07, delay: 0 },
    { freq: 940, endFreq: 610, duration: 0.02, type: 'sine', gain: 0.032, delay: 0.012 },
  ],
  // Spider: three quick deal ticks
  sp_deal: [
    { freq: 560, endFreq: 380, duration: 0.022, type: 'triangle', gain: 0.045, delay: 0 },
    { freq: 620, endFreq: 420, duration: 0.022, type: 'triangle', gain: 0.045, delay: 0.032 },
    { freq: 540, endFreq: 360, duration: 0.024, type: 'triangle', gain: 0.045, delay: 0.064 },
    { freq: 880, duration: 0.016, type: 'sine', gain: 0.025, delay: 0.085 },
  ],
  // Spider: a completed 13-card run locks into the foundation
  sp_complete: [
    { freq: 659.25, duration: 0.065, type: 'triangle', gain: 0.1, delay: 0 },
    { freq: 783.99, duration: 0.07, type: 'triangle', gain: 0.11, delay: 0.055 },
    { freq: 987.77, duration: 0.12, type: 'triangle', gain: 0.1, delay: 0.12 },
  ],
  // Spider: descending undo blip
  sp_undo: [
    { freq: 560, endFreq: 360, duration: 0.07, type: 'sine', gain: 0.085, delay: 0 },
    { freq: 280, duration: 0.05, type: 'sine', gain: 0.055, delay: 0.06 },
  ],
  // Spider: eight-column clear fanfare
  sp_win: [
    { freq: 523.25, duration: 0.08, type: 'triangle', gain: 0.13, delay: 0 },
    { freq: 659.25, duration: 0.08, type: 'triangle', gain: 0.13, delay: 0.06 },
    { freq: 783.99, duration: 0.09, type: 'triangle', gain: 0.14, delay: 0.12 },
    { freq: 1046.5, duration: 0.12, type: 'triangle', gain: 0.14, delay: 0.18 },
    { freq: 1318.5, duration: 0.18, type: 'sine', gain: 0.1, delay: 0.27 },
  ],
  // Spider: muted wooden buzz for an illegal move
  sp_invalid: [
    { freq: 190, endFreq: 152, duration: 0.07, type: 'square', gain: 0.05, delay: 0 },
    { freq: 142, endFreq: 112, duration: 0.09, type: 'triangle', gain: 0.07, delay: 0.05 },
  ],
  // Tetris: soft lateral shift tick
  tt_move: [
    { freq: 310, endFreq: 270, duration: 0.025, type: 'triangle', gain: 0.045, delay: 0 },
  ],
  // Tetris: crisp rotational chirp
  tt_rotate: [
    { freq: 520, endFreq: 680, duration: 0.032, type: 'triangle', gain: 0.06, delay: 0 },
    { freq: 1040, endFreq: 1220, duration: 0.02, type: 'sine', gain: 0.03, delay: 0.018 },
  ],
  // Tetris: soft muted wood-knock when a rotation cannot fit any SRS kick
  tt_blocked: [
    { freq: 148, endFreq: 112, duration: 0.036, type: 'triangle', gain: 0.06, delay: 0 },
  ],
  // Tetris: hard-drop thump
  tt_drop: [
    { freq: 230, endFreq: 118, duration: 0.075, type: 'triangle', gain: 0.11, delay: 0 },
    { freq: 96, endFreq: 62, duration: 0.09, type: 'square', gain: 0.04, delay: 0.01 },
  ],
  // Tetris: crisp lock knock
  tt_lock: [
    { freq: 186, endFreq: 96, duration: 0.05, type: 'triangle', gain: 0.11, delay: 0 },
    { freq: 720, endFreq: 430, duration: 0.018, type: 'sine', gain: 0.04, delay: 0.008 },
  ],
  // Tetris: single/double/triple line-clear sparkle
  tt_clear: [
    { freq: 523.25, duration: 0.055, type: 'triangle', gain: 0.1, delay: 0 },
    { freq: 659.25, duration: 0.06, type: 'triangle', gain: 0.11, delay: 0.035 },
    { freq: 783.99, duration: 0.08, type: 'triangle', gain: 0.12, delay: 0.075 },
  ],
  // Tetris: four-line Tetris fanfare
  tt_tetris: [
    { freq: 523.25, duration: 0.08, type: 'triangle', gain: 0.14, delay: 0 },
    { freq: 659.25, duration: 0.08, type: 'triangle', gain: 0.14, delay: 0.06 },
    { freq: 783.99, duration: 0.08, type: 'triangle', gain: 0.14, delay: 0.12 },
    { freq: 1046.5, duration: 0.1, type: 'triangle', gain: 0.15, delay: 0.18 },
    { freq: 1318.5, duration: 0.2, type: 'triangle', gain: 0.16, delay: 0.26 },
  ],
  // Tetris: T-Spin sparkle, high and short so quick spins do not fatigue
  tt_tspin: [
    { freq: 880, duration: 0.045, type: 'triangle', gain: 0.09, delay: 0 },
    { freq: 1174.66, duration: 0.05, type: 'triangle', gain: 0.1, delay: 0.04 },
    { freq: 1567.98, duration: 0.09, type: 'sine', gain: 0.085, delay: 0.09 },
  ],
  // Tetris: descending game-over cadence
  tt_gameover: [
    { freq: 392, endFreq: 329.63, duration: 0.15, type: 'triangle', gain: 0.11, delay: 0 },
    { freq: 261.63, endFreq: 196, duration: 0.16, type: 'triangle', gain: 0.1, delay: 0.13 },
    { freq: 174.61, endFreq: 110, duration: 0.26, type: 'sine', gain: 0.1, delay: 0.27 },
  ],
  // Tetris: muted hold-slot click
  tt_hold: [
    { freq: 440, endFreq: 520, duration: 0.035, type: 'triangle', gain: 0.06, delay: 0 },
    { freq: 330, duration: 0.045, type: 'sine', gain: 0.05, delay: 0.045 },
  ],
  // Water Sort: smooth pour glissando
  ws_pour: [
    { freq: 700, endFreq: 320, duration: 0.18, type: 'sine', gain: 0.07, delay: 0 },
    { freq: 980, endFreq: 540, duration: 0.12, type: 'sine', gain: 0.035, delay: 0.02 },
    { freq: 240, endFreq: 180, duration: 0.1, type: 'triangle', gain: 0.025, delay: 0.09 },
  ],
  // Water Sort: a bottle reaches a single-colour full state
  ws_complete: [
    { freq: 659.25, duration: 0.07, type: 'triangle', gain: 0.1, delay: 0 },
    { freq: 880, duration: 0.08, type: 'triangle', gain: 0.11, delay: 0.055 },
    { freq: 1174.66, duration: 0.12, type: 'sine', gain: 0.08, delay: 0.12 },
  ],
  // Water Sort: level-clear arpeggio
  ws_win: [
    { freq: 523.25, duration: 0.08, type: 'triangle', gain: 0.13, delay: 0 },
    { freq: 659.25, duration: 0.08, type: 'triangle', gain: 0.13, delay: 0.06 },
    { freq: 783.99, duration: 0.09, type: 'triangle', gain: 0.14, delay: 0.12 },
    { freq: 1046.5, duration: 0.2, type: 'triangle', gain: 0.15, delay: 0.19 },
  ],
  // Water Sort: low muted buzz for an impossible pour
  ws_invalid: [
    { freq: 180, endFreq: 144, duration: 0.075, type: 'square', gain: 0.045, delay: 0 },
    { freq: 136, endFreq: 108, duration: 0.095, type: 'triangle', gain: 0.065, delay: 0.05 },
  ],
  // Water Sort: descending undo blip
  ws_undo: [
    { freq: 540, endFreq: 350, duration: 0.07, type: 'sine', gain: 0.08, delay: 0 },
    { freq: 270, duration: 0.05, type: 'sine', gain: 0.05, delay: 0.06 },
  ],
  // Water Sort: bottle pick-up click
  ws_select: [
    { freq: 500, endFreq: 620, duration: 0.03, type: 'triangle', gain: 0.06, delay: 0 },
    { freq: 900, duration: 0.018, type: 'sine', gain: 0.035, delay: 0.028 },
  ],
  // Snake: quick direction tick
  sn_turn: [
    { freq: 460, endFreq: 360, duration: 0.025, type: 'triangle', gain: 0.045, delay: 0 },
  ],
  // Snake: juicy two-part apple chomp
  sn_eat: [
    { freq: 300, endFreq: 190, duration: 0.028, type: 'triangle', gain: 0.08, delay: 0 },
    { freq: 620, endFreq: 430, duration: 0.026, type: 'sine', gain: 0.055, delay: 0.025 },
    { freq: 180, duration: 0.035, type: 'triangle', gain: 0.04, delay: 0.045 },
  ],
  // Snake: golden fruit sparkle
  sn_bonus: [
    { freq: 880, duration: 0.05, type: 'triangle', gain: 0.08, delay: 0 },
    { freq: 1174.66, duration: 0.055, type: 'triangle', gain: 0.09, delay: 0.045 },
    { freq: 1567.98, duration: 0.12, type: 'sine', gain: 0.075, delay: 0.1 },
  ],
  // Snake: descending crash cadence
  sn_gameover: [
    { freq: 330, endFreq: 220, duration: 0.14, type: 'triangle', gain: 0.11, delay: 0 },
    { freq: 196, endFreq: 110, duration: 0.24, type: 'sine', gain: 0.1, delay: 0.12 },
  ],
  // Snake: full-board winning flourish
  sn_win: [
    { freq: 523.25, duration: 0.08, type: 'triangle', gain: 0.13, delay: 0 },
    { freq: 659.25, duration: 0.08, type: 'triangle', gain: 0.13, delay: 0.06 },
    { freq: 783.99, duration: 0.09, type: 'triangle', gain: 0.14, delay: 0.12 },
    { freq: 1046.5, duration: 0.2, type: 'triangle', gain: 0.15, delay: 0.19 },
  ],
  // Texas Hold'em: crisp card flick, clay chip clink, knuckle check, fold swoosh, pot win/lose
  th_deal: [
    { freq: 520, endFreq: 310, duration: 0.04, type: 'triangle', gain: 0.08, delay: 0 },
    { freq: 980, endFreq: 620, duration: 0.022, type: 'sine', gain: 0.045, delay: 0.01 },
  ],
  th_chip: [
    { freq: 1480, endFreq: 1120, duration: 0.032, type: 'sine', gain: 0.085, delay: 0 },
    { freq: 1960, endFreq: 1520, duration: 0.036, type: 'triangle', gain: 0.06, delay: 0.028 },
  ],
  th_check: [
    { freq: 210, endFreq: 130, duration: 0.045, type: 'triangle', gain: 0.12, delay: 0 },
    { freq: 230, endFreq: 140, duration: 0.045, type: 'triangle', gain: 0.1, delay: 0.075 },
  ],
  th_fold: [
    { freq: 380, endFreq: 190, duration: 0.08, type: 'sine', gain: 0.075, delay: 0 },
  ],
  th_win: [
    { freq: 523.25, duration: 0.085, type: 'triangle', gain: 0.13, delay: 0 },
    { freq: 659.25, duration: 0.085, type: 'triangle', gain: 0.13, delay: 0.065 },
    { freq: 783.99, duration: 0.1, type: 'triangle', gain: 0.14, delay: 0.13 },
    { freq: 1046.5, duration: 0.18, type: 'triangle', gain: 0.15, delay: 0.2 },
  ],
  th_lose: [
    { freq: 349.23, endFreq: 293.66, duration: 0.11, type: 'sine', gain: 0.1, delay: 0 },
    { freq: 261.63, endFreq: 196, duration: 0.16, type: 'sine', gain: 0.1, delay: 0.1 },
  ],
  // Blackjack: brisk shoe slide, chip stack, hit snap, bust thud, win triad, 3:2 blackjack fanfare
  bj_deal: [
    { freq: 480, endFreq: 290, duration: 0.04, type: 'triangle', gain: 0.08, delay: 0 },
    { freq: 880, endFreq: 560, duration: 0.025, type: 'sine', gain: 0.045, delay: 0.012 },
  ],
  bj_chip: [
    { freq: 1560, endFreq: 1200, duration: 0.03, type: 'sine', gain: 0.08, delay: 0 },
    { freq: 2093, endFreq: 1620, duration: 0.032, type: 'triangle', gain: 0.055, delay: 0.026 },
  ],
  bj_hit: [
    { freq: 620, endFreq: 420, duration: 0.038, type: 'triangle', gain: 0.09, delay: 0 },
    { freq: 1040, endFreq: 740, duration: 0.02, type: 'sine', gain: 0.04, delay: 0.01 },
  ],
  bj_bust: [
    { freq: 246.94, endFreq: 155.56, duration: 0.13, type: 'sawtooth', gain: 0.1, delay: 0 },
    { freq: 174.61, endFreq: 110, duration: 0.18, type: 'triangle', gain: 0.11, delay: 0.09 },
  ],
  bj_win: [
    { freq: 523.25, duration: 0.085, type: 'triangle', gain: 0.13, delay: 0 },
    { freq: 659.25, duration: 0.09, type: 'triangle', gain: 0.13, delay: 0.07 },
    { freq: 783.99, duration: 0.15, type: 'triangle', gain: 0.14, delay: 0.14 },
  ],
  bj_blackjack: [
    { freq: 587.33, duration: 0.08, type: 'triangle', gain: 0.13, delay: 0 },
    { freq: 783.99, duration: 0.085, type: 'triangle', gain: 0.14, delay: 0.06 },
    { freq: 1046.5, duration: 0.095, type: 'triangle', gain: 0.15, delay: 0.12 },
    { freq: 1567.98, duration: 0.22, type: 'sine', gain: 0.14, delay: 0.185 },
  ],
  action: [
    { freq: 440, endFreq: 660, duration: 0.09, type: 'triangle', gain: 0.14, delay: 0 },
  ],
  win: [
    { freq: 523.25, duration: 0.11, type: 'triangle', gain: 0.14, delay: 0 },
    { freq: 659.25, duration: 0.11, type: 'triangle', gain: 0.14, delay: 0.09 },
    { freq: 783.99, duration: 0.18, type: 'triangle', gain: 0.16, delay: 0.18 },
  ],
  lose: [
    { freq: 330, endFreq: 210, duration: 0.16, type: 'sine', gain: 0.12, delay: 0 },
  ],
  dice: [
    { freq: 640, endFreq: 420, duration: 0.04, type: 'square', gain: 0.06, delay: 0 },
    { freq: 760, endFreq: 500, duration: 0.04, type: 'square', gain: 0.06, delay: 0.05 },
  ],
  // Monopoly: crisp ivory-on-wood toss + double-bounce rattle
  mp_dice: [
    { freq: 420, endFreq: 210, duration: 0.036, type: 'triangle', gain: 0.11, delay: 0 },
    { freq: 980, endFreq: 560, duration: 0.022, type: 'sine', gain: 0.06, delay: 0.01 },
    { freq: 340, endFreq: 160, duration: 0.045, type: 'triangle', gain: 0.13, delay: 0.18 },
    { freq: 1120, endFreq: 640, duration: 0.02, type: 'sine', gain: 0.065, delay: 0.185 },
    { freq: 390, endFreq: 200, duration: 0.038, type: 'triangle', gain: 0.1, delay: 0.34 },
    { freq: 860, endFreq: 520, duration: 0.024, type: 'sine', gain: 0.055, delay: 0.44 },
  ],
});

export function createSoundEngine({ muted = false } = {}) {
  let isMuted = Boolean(muted);
  let audioCtx = null;

  function ensureContext() {
    if (isMuted) return null;
    try {
      const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Ctx) return null;
      if (!audioCtx) {
        audioCtx = new Ctx();
      }
      if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        const res = audioCtx.resume();
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      }
      return audioCtx;
    } catch (_) {
      audioCtx = null;
      return null;
    }
  }

  function tone({ freq = 440, endFreq = null, duration = 0.08, type = 'triangle', gain = 0.12, delay = 0 } = {}) {
    const ctx = ensureContext();
    if (!ctx) return;
    try {
      const start = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);
      if (endFreq !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + duration);
      }
      amp.gain.setValueAtTime(0.0001, start);
      const attack = Math.min(0.01, duration * 0.35);
      amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + attack);
      amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      osc.connect(amp);
      amp.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration + 0.02);
    } catch (_) {}
  }

  function play(kind) {
    if (isMuted) return;
    try {
      const steps = SOUND_PRESETS[kind];
      if (steps) {
        for (const step of steps) {
          tone(step);
        }
        return;
      }
      tone({ freq: 440, duration: 0.05, gain: 0.08 });
    } catch (_) {}
  }

  function safeSuspend() {
    if (!audioCtx || audioCtx.state !== 'running' || typeof audioCtx.suspend !== 'function') return;
    try {
      const res = audioCtx.suspend();
      if (res && typeof res.catch === 'function') res.catch(() => {});
    } catch (_) {}
  }

  function setMuted(next) {
    isMuted = Boolean(next);
    if (isMuted) safeSuspend();
  }

  function getMuted() {
    return isMuted;
  }

  function suspend() {
    safeSuspend();
  }

  function dispose() {
    if (!audioCtx) return;
    const ctx = audioCtx;
    audioCtx = null;
    try {
      if (typeof ctx.suspend === 'function') {
        const res = ctx.suspend();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }
    } catch (_) {}
    try {
      if (typeof ctx.close === 'function') {
        const res = ctx.close();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }
    } catch (_) {}
  }

  return {
    play,
    setMuted,
    getMuted,
    suspend,
    dispose,
  };
}
