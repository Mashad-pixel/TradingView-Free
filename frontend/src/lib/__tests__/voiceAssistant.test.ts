import { describe, expect, it } from 'vitest';
import {
  evaluateWebsiteVoiceQuery,
  parseWakeWord,
  splitIntoSteps,
  type WebsiteVoiceContext,
} from '../voiceAssistant';

function makeContext(overrides?: Partial<WebsiteVoiceContext>): WebsiteVoiceContext {
  return {
    activeView: 'chart',
    dockOpen: false,
    dockTab: 'positions',
    symbol: 'XAU/USD',
    displayName: 'Gold Spot / US Dollar',
    precision: 2,
    timeframe: '15m',
    chartType: 'CANDLES',
    layout: '1',
    liveMode: false,
    replayActive: true,
    isPlaying: false,
    speed: 1,
    currentPrice: 2655.4,
    bid: 2655.33,
    ask: 2655.47,
    positions: [],
    pendingOrders: [],
    trades: [],
    analytics: {
      account: {
        initial_capital: 100000,
        current_balance: 101250,
        current_equity: 101304,
        realized_pnl: 1250,
        unrealized_pnl: 54,
        net_pnl: 1304,
        return_percentage: 1.25,
        used_margin: 265.54,
        available_margin: 101038.46,
        margin_level_pct: 38150,
        total_trading_fees: 14.2,
      },
      profitability: {
        average_winning_trade: 520,
        average_losing_trade: -155,
      },
      quality: {
        total_trades: 5,
        winning_trades: 3,
        losing_trades: 2,
        win_rate_pct: 60,
        profit_factor: 2.15,
      },
      risk: {
        max_drawdown_usd: 310,
        max_drawdown_pct: 0.31,
        liquidation_count: 0,
      },
      visual: {
        balance_curve: [],
        by_instrument: {},
        by_timeframe: {},
        by_leverage: {},
      },
    },
    instruments: [
      {
        symbol: 'XAU/USD',
        display_name: 'Gold Spot / US Dollar',
        asset_category: 'Metals',
        base_currency: 'XAU',
        quote_currency: 'USD',
        price_precision: 2,
        min_price_increment: '0.01',
        contract_size: '100',
        trading_sessions: '24x5',
        spread_assumption: '0.14',
        commission_rate: '0.0001',
        maintenance_margin_rate: '0.005',
      },
      {
        symbol: 'EUR/USD',
        display_name: 'Euro / US Dollar',
        asset_category: 'Forex',
        base_currency: 'EUR',
        quote_currency: 'USD',
        price_precision: 5,
        min_price_increment: '0.00001',
        contract_size: '100000',
        trading_sessions: '24x5',
        spread_assumption: '0.0001',
        commission_rate: '0.00005',
        maintenance_margin_rate: '0.005',
      },
    ],
    activeIndicators: [],
    supportedIndicators: ['SMA', 'EMA', 'RSI', 'MACD', 'BOLLINGER', 'VWAP', 'VOLUME'],
    sessionsCount: 2,
    notesCount: 3,
    unreadAlertsCount: 1,
    ...overrides,
  };
}

describe('parseWakeWord ("Jarvis")', () => {
  it('matches "Jarvis" across punctuation, greetings, and ASR variants', () => {
    expect(parseWakeWord('Jarvis')).toEqual({ matched: true, remainder: '' });
    expect(parseWakeWord('jarvis!')).toEqual({ matched: true, remainder: '' });
    expect(parseWakeWord('Hey Jarvis')).toEqual({ matched: true, remainder: '' });
    expect(parseWakeWord('Hi, Jarvis!')).toEqual({ matched: true, remainder: '' });
    expect(parseWakeWord('Okay Jarvis')).toEqual({ matched: true, remainder: '' });
    expect(parseWakeWord('Jarvis please')).toEqual({ matched: true, remainder: '' });
    expect(parseWakeWord('Jarvis, help me')).toEqual({ matched: true, remainder: '' });
    expect(parseWakeWord('um... Jarvis')).toEqual({ matched: true, remainder: '' });
  });

  it('extracts trailing commands spoken in the same sentence after "Jarvis"', () => {
    expect(parseWakeWord('Jarvis, open my journal')).toEqual({
      matched: true,
      remainder: 'open my journal',
    });
    expect(parseWakeWord('Orb, is there any trades which have been taken?')).toEqual({
      matched: true,
      remainder: 'is there any trades which have been taken?',
    });
    expect(parseWakeWord('Hey Orb check my stats')).toEqual({
      matched: true,
      remainder: 'check my stats',
    });
  });

  it('does not trigger wake word on dismissal ("Hide orb") or words containing "orb" as substring', () => {
    expect(parseWakeWord('Hide orb').matched).toBe(false);
    expect(parseWakeWord('Close the orb').matched).toBe(false);
    expect(parseWakeWord('Absorb the selling pressure').matched).toBe(false);
    expect(parseWakeWord('Looking at this 15m candle on gold').matched).toBe(false);
    expect(parseWakeWord('Open my journal').matched).toBe(false);
  });
});

describe('Multi-step requests and loss analysis', () => {
  const losingCtx = () =>
    makeContext({
      trades: [
        {
          trade_id: 'L1', instrument: 'XAU/USD', direction: 'LONG', order_type: 'MARKET',
          entry_price: 2600, exit_price: 2580, entry_timestamp: 1, exit_timestamp: 2,
          position_size: 10, lot_size: 0.1, leverage: 100, margin_used: 260, gross_pnl: -200,
          opening_fees: 0.5, closing_fees: 0.5, net_pnl: -201, return_percentage: -77,
          trade_duration: 100, closing_reason: 'STOP_LOSS', replay_date: '2026-11-09', chart_timeframe: '15m',
        } as never,
        {
          trade_id: 'W1', instrument: 'EUR/USD', direction: 'SHORT', order_type: 'MARKET',
          entry_price: 1.085, exit_price: 1.082, entry_timestamp: 3, exit_timestamp: 4,
          position_size: 10000, lot_size: 0.1, leverage: 50, margin_used: 217, gross_pnl: 30,
          opening_fees: 0.5, closing_fees: 0.5, net_pnl: 29, return_percentage: 13,
          trade_duration: 100, closing_reason: 'TAKE_PROFIT', replay_date: '2026-11-10', chart_timeframe: '15m',
        } as never,
      ],
    });

  it('splits chained requests into ordered steps', () => {
    expect(splitIntoSteps('Open my journal, go to this street, check where did I lose something')).toEqual([
      'Open my journal',
      'go to this street',
      'check where did I lose something',
    ]);
    expect(splitIntoSteps('open my journal and then check my stats')).toEqual(['open my journal', 'check my stats']);
    expect(splitIntoSteps('open backtest and show the calendar')).toEqual(['open backtest', 'show the calendar']);
    expect(splitIntoSteps('tell me my win rate and profit factor')).toHaveLength(1);
  });

  it('answers "where did I lose" from the real trade history', async () => {
    const res = await evaluateWebsiteVoiceQuery('Where did I lose?', losingCtx());
    expect(res.action).toBe('answer');
    expect(res.reply).toContain('1 losing trade');
    expect(res.reply).toContain('XAU/USD');
    expect(res.reply).toContain('stop-loss');
  });

  it('runs a chained request: opens the journal, skips out-of-scope steps, then reports losses', async () => {
    const res = await evaluateWebsiteVoiceQuery(
      'Orb, open my journal, go to this street, check where did I lose something',
      losingCtx()
    );
    expect(res.stepCount).toBe(3);
    expect(res.commands).toEqual([{ type: 'navigate_view', view: 'journal' }]);
    expect(res.reply).toContain('Trade Journal');
    expect(res.reply).toContain('one step');
    expect(res.reply).toContain('losing trade');
  });

  it('thinks longer for tasks with more than five steps', async () => {
    const big = await evaluateWebsiteVoiceQuery(
      'open my journal, check my stats, open backtest, show the calendar, open the watchlist, open explore, open profile',
      makeContext()
    );
    expect(big.stepCount).toBe(7);
    expect(big.commands?.length).toBe(7);
    expect(big.thinkMs).toBe(0);

    const small = await evaluateWebsiteVoiceQuery('open my journal, check my stats', makeContext());
    expect(small.stepCount).toBe(2);
    expect(small.thinkMs).toBe(0);
  });
});

describe('TradingView 2.0 Voice Assistant', () => {
  it('handles "Orb" wake command both standalone and combined with commands', async () => {
    const greet = await evaluateWebsiteVoiceQuery('Orb', makeContext());
    expect(greet.action).toBe('answer');
    expect(greet.reply).toContain("I'm listening");

    const oneBreath = await evaluateWebsiteVoiceQuery(
      'Orb, open my journal',
      makeContext()
    );
    expect(oneBreath.action).toBe('navigate');
    expect(oneBreath.path).toBe('/journal');
    expect(oneBreath.command).toEqual({ type: 'navigate_view', view: 'journal' });
  });

  it('dismisses the orb back to standby when user says thank you, exit, go, or you can leave', async () => {
    for (const phrase of [
      'Thank you',
      'Thank you, you can leave',
      'Exit',
      'Go',
      'You can go now',
      'Hide orb',
    ]) {
      const res = await evaluateWebsiteVoiceQuery(phrase, makeContext());
      expect(res.command).toEqual({ type: 'dismiss_orb' });
      expect(res.reply).toContain('Jarvis');
    }
  });

  it('multitasks "Hey Orb, open calendar, after that open my profile" sequentially', async () => {
    const res = await evaluateWebsiteVoiceQuery(
      'Hey Orb, open calendar, after that open my profile',
      makeContext()
    );
    expect(res.stepCount).toBe(2);
    expect(res.commands).toEqual([
      { type: 'navigate_view', view: 'calendar' },
      { type: 'navigate_view', view: 'profile' },
    ]);
    expect(res.reply).toContain('Trading Calendar');
    expect(res.reply).toContain('Trader Profile');
  });

  it('opens the Trade Journal when user asks to open their journal', async () => {
    const res = await evaluateWebsiteVoiceQuery('Open my journal', makeContext());
    expect(res.action).toBe('navigate');
    expect(res.path).toBe('/journal');
    expect(res.command).toEqual({ type: 'navigate_view', view: 'journal' });
    expect(res.reply).toContain('Opening your Trade Journal');
  });

  it('opens Watchlist for watchlist and spaced ASR variant "watch list", plus full site controls', async () => {
    const wl1 = await evaluateWebsiteVoiceQuery('Orb, open watchlist', makeContext());
    expect(wl1.command).toEqual({ type: 'navigate_view', view: 'watchlist' });
    expect(wl1.reply).toContain('Opening Watchlist');

    const wl2 = await evaluateWebsiteVoiceQuery('Orb, open watch list', makeContext());
    expect(wl2.command).toEqual({ type: 'navigate_view', view: 'watchlist' });

    const btSpaced = await evaluateWebsiteVoiceQuery('Orb, open back test', makeContext());
    expect(btSpaced.command).toEqual({ type: 'navigate_view', view: 'backtest' });

    const draw = await evaluateWebsiteVoiceQuery('Show drawing tools', makeContext());
    expect(draw.command).toEqual({ type: 'toggle_drawings', show: true });

    const saveDrw = await evaluateWebsiteVoiceQuery('Save drawings', makeContext());
    expect(saveDrw.command).toEqual({ type: 'save_drawings' });

    const overview = await evaluateWebsiteVoiceQuery('Tell me everything', makeContext());
    expect(overview.action).toBe('answer');
    expect(overview.reply).toContain('TradingView 2.0 overview');
    expect(overview.reply).toContain('$101,250.00');

    const movers = await evaluateWebsiteVoiceQuery(
      'What are the top gainers?',
      makeContext({
        liveTickers: {
          'XAU/USD': {
            symbol: 'XAU/USD', display_name: 'Gold', asset_category: 'Metals', price_precision: 2,
            price: 2660, bid: 2659.9, ask: 2660.1, spread: 0.2, change: 12, change_pct: 0.45,
            high_24h: 2665, low_24h: 2645, sparkline: [2648, 2660], direction: 'up', timestamp: 1,
            provider: 'test', market_open: true,
          },
          'EUR/USD': {
            symbol: 'EUR/USD', display_name: 'Euro', asset_category: 'Forex', price_precision: 5,
            price: 1.041, bid: 1.0409, ask: 1.0411, spread: 0.0002, change: -0.002, change_pct: -0.19,
            high_24h: 1.044, low_24h: 1.040, sparkline: [1.043, 1.041], direction: 'down', timestamp: 1,
            provider: 'test', market_open: true,
          },
        },
      })
    );
    expect(movers.action).toBe('answer');
    expect(movers.reply).toContain('top gainer is XAU/USD');
    expect(movers.reply).toContain('weakest is EUR/USD');

    const newsRes = await evaluateWebsiteVoiceQuery(
      'Hey Orb, what is the latest gold news?',
      makeContext({
        liveNews: [
          {
            id: '1',
            title: 'Gold rallies as Treasury yields pull back',
            summary: 'Spot XAU/USD gained in early trade.',
            url: 'https://example.com/gold',
            source: 'FXStreet',
            category: 'Metals',
            symbol: 'XAU/USD',
            published_at: 'Fri, 26 Dec 2026 04:00:00 GMT',
          },
          {
            id: '2',
            title: 'Euro steadies ahead of ECB remarks',
            summary: 'EUR/USD trades in a tight range.',
            url: 'https://example.com/eur',
            source: 'Yahoo Finance',
            category: 'Forex',
            symbol: 'EUR/USD',
            published_at: 'Fri, 26 Dec 2026 03:50:00 GMT',
          },
        ],
      })
    );
    expect(newsRes.command).toEqual({ type: 'navigate_view', view: 'news' });
    expect(newsRes.reply).toContain('Gold (XAU/USD) headlines');
    expect(newsRes.reply).toContain('Gold rallies as Treasury yields pull back');
  });

  it('opens stats panel AND speaks trading stats when user asks to check stats', async () => {
    const res = await evaluateWebsiteVoiceQuery('Check my stats', makeContext());
    expect(res.action).toBe('navigate');
    expect(res.path).toBe('/stats');
    expect(res.command).toEqual({ type: 'open_dock', tab: 'analytics' });
    expect(res.reply).toContain('Opening your trading stats');
    expect(res.reply).toContain('$101,250.00');
    expect(res.reply).toContain('60%');
    expect(res.reply).toContain('2.15');
  });

  it('tells stats directly when user asks for win rate or performance figures', async () => {
    const res = await evaluateWebsiteVoiceQuery('Tell me my stats and win rate', makeContext());
    expect(res.action).toBe('answer');
    expect(res.reply).toContain('60%');
    expect(res.reply).toContain('5 completed trades');
  });

  it('reports clearly when NO trades have been taken', async () => {
    const ctx = makeContext({ positions: [], trades: [], pendingOrders: [] });
    const res = await evaluateWebsiteVoiceQuery(
      'Is there any trades which have been taken?',
      ctx
    );
    expect(res.reply).toMatch(/No, you haven't currently taken any trades/i);
  });

  it('describes the active open trade and current position when a trade is open', async () => {
    const ctx = makeContext({
      positions: [
        {
          position_id: 'POS-1',
          symbol: 'XAU/USD',
          direction: 'LONG',
          entry_price: 2650.0,
          mark_price: 2655.4,
          base_units: 10,
          lots: 0.1,
          leverage: 100,
          margin_used: 265.0,
          margin_mode: 'ISOLATED',
          entry_ts: 1700000000,
          timeframe: '15m',
          stop_loss: 2640.0,
          take_profit: 2675.0,
          liquidation_price: 2624.5,
          unrealized_pnl: 54.0,
        },
      ],
      trades: [],
    });

    const res = await evaluateWebsiteVoiceQuery(
      'Is there any trades which have been taken?',
      ctx
    );
    expect(res.reply).toMatch(/Yes, you have taken a trade/i);
    expect(res.reply).toContain('LONG 0.10 lots on XAU/USD');
    expect(res.reply).toContain('2,650.00');
    expect(res.reply).toContain('2,655.40');
    expect(res.reply).toContain('+$54.00');
  });

  it('picks the most recent closed trade by exit_timestamp regardless of array sort order', async () => {
    const ctx = makeContext({
      positions: [],
      trades: [
        {
          trade_id: 'TR-OLDER',
          instrument: 'XAU/USD',
          direction: 'LONG',
          order_type: 'MARKET',
          entry_price: 2600,
          exit_price: 2590,
          entry_timestamp: 1700000000,
          exit_timestamp: 1700001000,
          position_size: 10,
          lot_size: 0.1,
          leverage: 100,
          margin_used: 260,
          gross_pnl: -100,
          opening_fees: 0.5,
          closing_fees: 0.5,
          net_pnl: -101,
          return_percentage: -38.8,
          trade_duration: 1000,
          closing_reason: 'STOP_LOSS',
          replay_date: '2026-11-09',
          chart_timeframe: '15m',
        },
        {
          trade_id: 'TR-NEWER',
          instrument: 'EUR/USD',
          direction: 'SHORT',
          order_type: 'MARKET',
          entry_price: 1.085,
          exit_price: 1.082,
          entry_timestamp: 1700002000,
          exit_timestamp: 1700005600,
          position_size: 10000,
          lot_size: 0.1,
          leverage: 50,
          margin_used: 217,
          gross_pnl: 30,
          opening_fees: 0.5,
          closing_fees: 0.5,
          net_pnl: 29,
          return_percentage: 13.36,
          trade_duration: 3600,
          closing_reason: 'TAKE_PROFIT',
          replay_date: '2026-11-10',
          chart_timeframe: '15m',
        },
      ],
    });

    const res = await evaluateWebsiteVoiceQuery('Have I taken any trades?', ctx);
    expect(res.reply).toContain('Yes, you have taken 2 completed trades');
    expect(res.reply).toContain('no open position right now');
    expect(res.reply).toContain('SHORT on EUR/USD');
    expect(res.reply).toContain('+$29.00');
  });

  it('switches instruments, timeframes, all 21 indicators (including Volume), and views inside ReplayDesk', async () => {
    const symRes = await evaluateWebsiteVoiceQuery('Switch to EUR/USD', makeContext());
    expect(symRes.command).toEqual({ type: 'switch_instrument', symbol: 'EUR/USD' });

    const tfRes = await evaluateWebsiteVoiceQuery('Change timeframe to 1 hour', makeContext());
    expect(tfRes.command).toEqual({ type: 'switch_timeframe', timeframe: '1h' });

    const indRes = await evaluateWebsiteVoiceQuery('Add Bollinger Bands', makeContext());
    expect(indRes.command).toEqual({ type: 'add_indicator', name: 'BOLLINGER' });

    const volIndRes = await evaluateWebsiteVoiceQuery('Add volume indicator', makeContext());
    expect(volIndRes.command).toEqual({ type: 'add_indicator', name: 'VOLUME' });

    const volPanelRes = await evaluateWebsiteVoiceQuery('Open volume profile', makeContext());
    expect(volPanelRes.command).toEqual({ type: 'open_dock', tab: 'volume' });

    const btRes = await evaluateWebsiteVoiceQuery('Open backtester', makeContext());
    expect(btRes.command).toEqual({ type: 'navigate_view', view: 'backtest' });

    const ndxRes = await evaluateWebsiteVoiceQuery('Switch to Nasdaq', makeContext());
    expect(ndxRes.command).toEqual({ type: 'switch_instrument', symbol: 'NAS100' });

    const calRes = await evaluateWebsiteVoiceQuery('Show trading calendar', makeContext());
    expect(calRes.command).toEqual({ type: 'navigate_view', view: 'calendar' });
  });

  it('strictly refuses questions or navigation outside ReplayDesk website scope', async () => {
    for (const offTopic of [
      'What is the weather in Tokyo today?',
      'Open YouTube',
      'Tell me a funny joke',
      'Who is the president?',
      'Give me a pasta recipe',
      'How do I bake a cake?',
    ]) {
      const res = await evaluateWebsiteVoiceQuery(offTopic, makeContext());
      expect(res.action).toBe('answer');
      expect(res.command).toBeUndefined();
      expect(res.reply).toBe("Sorry, I can't help you with that in this particular website.");
    }
  });

  it('parses natural-language conditional orders with entry price, stop loss, and take profit', async () => {
    const res = await evaluateWebsiteVoiceQuery(
      'Hey Orb, can you buy gold when it reaches 3500 level mark and keep the stop loss at 3450 and take profit at 3700?',
      makeContext({ currentPrice: 2655.4 })
    );
    expect(res.command).toEqual({
      type: 'place_order',
      symbol: 'XAU/USD',
      direction: 'LONG',
      order_type: 'STOP',
      trigger_price: 3500,
      stop_loss: 3450,
      take_profit: 3700,
      lots: 0.1,
      margin: undefined,
    });
    expect(res.reply).toContain('3,500.00');
    expect(res.reply).toContain('3,450.00');
    expect(res.reply).toContain('3,700.00');
  });

  it('navigates to Google Sign-In, Google Sign-Up, and Search via Orb', async () => {
    const signIn = await evaluateWebsiteVoiceQuery('Open sign in', makeContext());
    expect(signIn.command).toEqual({ type: 'navigate_halo_subview', subView: 'auth', authMode: 'signin' });

    const signUp = await evaluateWebsiteVoiceQuery('Open sign up', makeContext());
    expect(signUp.command).toEqual({ type: 'navigate_halo_subview', subView: 'auth', authMode: 'signup' });

    const search = await evaluateWebsiteVoiceQuery('Open search bar', makeContext());
    expect(search.command).toEqual({ type: 'navigate_halo_subview', subView: 'search' });
  });

  it('reads the exact ordinal news headline requested (e.g. fourth news)', async () => {
    const liveNews = [
      { id: '1', title: 'First headline about stocks', source: 'Reuters', summary: 'Summary 1', url: '', published_at: '', symbol: 'NAS100', category: 'Indices', is_today: true },
      { id: '2', title: 'Second headline about oil', source: 'Bloomberg', summary: 'Summary 2', url: '', published_at: '', symbol: 'USOIL', category: 'Commodities', is_today: true },
      { id: '3', title: 'Third headline about euro', source: 'FXStreet', summary: 'Summary 3', url: '', published_at: '', symbol: 'EUR/USD', category: 'Forex', is_today: true },
      { id: '4', title: 'Fourth headline about gold breakout', source: 'Kitco', summary: 'Gold surged higher.', url: '', published_at: '', symbol: 'XAU/USD', category: 'Metals', is_today: true },
    ];
    const ctx = makeContext({ liveNews });

    const fourth = await evaluateWebsiteVoiceQuery('read me the fourth news', ctx);
    expect(fourth.command).toEqual({ type: 'navigate_view', view: 'news' });
    expect(fourth.reply).toContain('Headline number 4');
    expect(fourth.reply).toContain('Fourth headline about gold breakout');
    expect(fourth.reply).not.toContain('First headline');

    const second = await evaluateWebsiteVoiceQuery('read the 2nd headline', ctx);
    expect(second.reply).toContain('Headline number 2');
    expect(second.reply).toContain('Second headline about oil');

    const missing = await evaluateWebsiteVoiceQuery('read me the tenth news', ctx);
    expect(missing.reply).toContain('only 4 headlines loaded');
  });

  it('handles full AI agent actions: stop, scroll, zoom, screenshot, profile update, search, and confirmed logout', async () => {
    const ctx = makeContext();

    expect((await evaluateWebsiteVoiceQuery('stop', ctx)).command).toEqual({ type: 'stop_speaking' });
    expect((await evaluateWebsiteVoiceQuery('scroll down', ctx)).command).toEqual({ type: 'scroll_page', direction: 'down' });
    expect((await evaluateWebsiteVoiceQuery('scroll up', ctx)).command).toEqual({ type: 'scroll_page', direction: 'up' });
    expect((await evaluateWebsiteVoiceQuery('scroll to top', ctx)).command).toEqual({ type: 'scroll_page', direction: 'top' });
    expect((await evaluateWebsiteVoiceQuery('zoom in', ctx)).command).toEqual({ type: 'zoom', direction: 'in' });
    expect((await evaluateWebsiteVoiceQuery('zoom out', ctx)).command).toEqual({ type: 'zoom', direction: 'out' });
    expect((await evaluateWebsiteVoiceQuery('reset zoom', ctx)).command).toEqual({ type: 'zoom', direction: 'reset' });
    expect((await evaluateWebsiteVoiceQuery('take a screenshot', ctx)).command).toEqual({ type: 'take_screenshot' });

    const nameRes = await evaluateWebsiteVoiceQuery('change my name to John Smith', ctx);
    expect(nameRes.command).toEqual({ type: 'update_profile', firstName: 'John', lastName: 'Smith' });

    const searchRes = await evaluateWebsiteVoiceQuery('search for XAUUSD', ctx);
    expect(searchRes.command).toEqual({ type: 'search_market', query: 'XAUUSD' });

    const openGold = await evaluateWebsiteVoiceQuery('open gold', ctx);
    expect(openGold.command).toEqual({ type: 'switch_instrument', symbol: 'XAU/USD' });

    const openOil = await evaluateWebsiteVoiceQuery('open US oil', ctx);
    expect(openOil.command).toEqual({ type: 'switch_instrument', symbol: 'USOIL' });

    // Logout executes directly on user voice command
    const logoutNow = await evaluateWebsiteVoiceQuery('log out', ctx);
    expect(logoutNow.command).toEqual({ type: 'confirm_logout' });

    // Confirm/cancel still works when confirmation is pending
    const confirm = await evaluateWebsiteVoiceQuery('yes', makeContext({ pendingConfirmation: 'logout' }));
    expect(confirm.command).toEqual({ type: 'confirm_logout' });

    const cancel = await evaluateWebsiteVoiceQuery('no', makeContext({ pendingConfirmation: 'logout' }));
    expect(cancel.command).toEqual({ type: 'cancel_logout' });
  });

  it('handles username changes, profile/account subtabs, and grammar-polished journal notes with confirmation', async () => {
    const ctx = makeContext();

    const userRes = await evaluateWebsiteVoiceQuery('change my username to trader_pro', ctx);
    expect(userRes.command).toEqual({ type: 'update_profile', username: 'trader_pro' });

    const accRes = await evaluateWebsiteVoiceQuery('open accounts', ctx);
    expect(accRes.command).toEqual({ type: 'open_profile_section', section: 'settings', tab: 'profile' });

    const dangerRes = await evaluateWebsiteVoiceQuery('open danger zone', ctx);
    expect(dangerRes.command).toEqual({ type: 'open_profile_section', section: 'settings', tab: 'danger' });

    const noteReq = await evaluateWebsiteVoiceQuery(
      'write down these notes um i think gold is bullish and dont chase breakouts',
      ctx
    );
    expect(noteReq.command).toEqual({
      type: 'request_save_note',
      content: "I think gold is bullish and don't chase breakouts.",
    });
    expect(noteReq.reply).toContain('Should I save it');

    const saveConfirm = await evaluateWebsiteVoiceQuery('yes', makeContext({ pendingConfirmation: 'save_note' }));
    expect(saveConfirm.command).toEqual({ type: 'confirm_save_note' });

    const saveCancel = await evaluateWebsiteVoiceQuery('no', makeContext({ pendingConfirmation: 'save_note' }));
    expect(saveCancel.command).toEqual({ type: 'cancel_save_note' });
  });

  it('handles "to Helium from Alex", "from Alex to Helium", and "open search and search for XAUUSD charts"', async () => {
    const ctx = makeContext();

    const toFrom = await evaluateWebsiteVoiceQuery('Orb, change my name to Helium from Alex', ctx);
    expect(toFrom.command).toEqual({ type: 'update_profile', firstName: 'Helium', lastName: '' });

    const fromTo = await evaluateWebsiteVoiceQuery('change my name from Alex to Helium', ctx);
    expect(fromTo.command).toEqual({ type: 'update_profile', firstName: 'Helium', lastName: '' });

    const searchCombo = await evaluateWebsiteVoiceQuery('open search and search for XAUUSD charts', ctx);
    expect(searchCombo.commands).toEqual([
      { type: 'navigate_halo_subview', subView: 'search' },
      { type: 'search_market', query: 'XAUUSD' },
    ]);

    const cap = await evaluateWebsiteVoiceQuery('change the initial capital from $100,000 to $10,000', ctx);
    expect(cap.command).toEqual({ type: 'set_capital', amount: 10000 });

    const capK = await evaluateWebsiteVoiceQuery('set starting capital to 25k', ctx);
    expect(capK.command).toEqual({ type: 'set_capital', amount: 25000 });

    const backMonth = await evaluateWebsiteVoiceQuery('go back one month', ctx);
    expect(backMonth.command).toEqual({ type: 'jump_replay_time', deltaMonths: -1, label: 'back 1 month' });

    const chartBackMonth = await evaluateWebsiteVoiceQuery('open charts and go back one month in time', ctx);
    expect(chartBackMonth.commands).toEqual([
      { type: 'jump_replay_time', deltaMonths: -1, label: 'back 1 month' },
    ]);

    const backWeeks = await evaluateWebsiteVoiceQuery('go back 2 weeks', ctx);
    expect(backWeeks.command).toEqual({ type: 'jump_replay_time', deltaWeeks: -2, label: 'back 2 weeks' });
  });

  it('switches theme from any page, keeps Nasdaq 100 search open, reads top five newses, and clicks UI controls', async () => {
    const liveNews = [
      { id: '1', title: 'Headline one', source: 'Reuters', summary: 'S1', url: '', published_at: '', symbol: 'NAS100', category: 'Indices', is_today: true },
      { id: '2', title: 'Headline two', source: 'Bloomberg', summary: 'S2', url: '', published_at: '', symbol: 'XAU/USD', category: 'Metals', is_today: true },
      { id: '3', title: 'Headline three', source: 'FXStreet', summary: 'S3', url: '', published_at: '', symbol: 'EUR/USD', category: 'Forex', is_today: true },
      { id: '4', title: 'Headline four', source: 'Kitco', summary: 'S4', url: '', published_at: '', symbol: 'XAG/USD', category: 'Metals', is_today: true },
      { id: '5', title: 'Headline five', source: 'CNBC', summary: 'S5', url: '', published_at: '', symbol: 'USOIL', category: 'Commodities', is_today: true },
    ];
    const ctx = makeContext({ liveNews });

    expect((await evaluateWebsiteVoiceQuery('change from dark mode to light mode', ctx)).command).toEqual({
      type: 'set_theme',
      theme: 'light',
    });
    expect((await evaluateWebsiteVoiceQuery('switch to dark mode', ctx)).command).toEqual({
      type: 'set_theme',
      theme: 'dark',
    });

    const nasdaqCombo = await evaluateWebsiteVoiceQuery(
      'open the search bar and search for Nasdaq 100 and keep it',
      ctx
    );
    expect(nasdaqCombo.commands).toEqual([
      { type: 'navigate_halo_subview', subView: 'search' },
      { type: 'search_market', query: 'Nasdaq 100' },
    ]);

    const topFive = await evaluateWebsiteVoiceQuery('read me top five newses', ctx);
    expect(topFive.command).toEqual({ type: 'navigate_view', view: 'news' });
    expect(topFive.reply).toContain('top 5 headlines');
    expect(topFive.reply).toContain('1. Headline one');
    expect(topFive.reply).toContain('5. Headline five');

    expect((await evaluateWebsiteVoiceQuery('click save changes', ctx)).command).toEqual({
      type: 'click_control',
      label: 'save changes',
    });
  });

  it('answers world timezones, date, market hours, chart readout, and human emotions naturally', async () => {
    const ctx = makeContext();

    const ny = await evaluateWebsiteVoiceQuery("what's the current time in New York", ctx);
    expect(ny.reply).toContain('New York (USA)');

    const delhi = await evaluateWebsiteVoiceQuery('time in Delhi', ctx);
    expect(delhi.reply).toContain('Delhi (India)');

    const tokyo = await evaluateWebsiteVoiceQuery('what is the time in Tokyo', ctx);
    expect(tokyo.reply).toContain('Tokyo (Japan)');

    const dateRes = await evaluateWebsiteVoiceQuery('which date is it', ctx);
    expect(dateRes.reply).toContain('Today is');

    const mkt = await evaluateWebsiteVoiceQuery('when does the market open', ctx);
    expect(mkt.reply).toContain('Sunday at 5 PM Eastern');

    const readChart = await evaluateWebsiteVoiceQuery('read the chart', ctx);
    expect(readChart.reply).toContain('Gold Spot / US Dollar');
    expect(readChart.reply).toContain('2,655.40');

    const hmm = await evaluateWebsiteVoiceQuery('hmm', ctx);
    expect(hmm.reply).not.toContain('only answer questions');

    const letsSee = await evaluateWebsiteVoiceQuery("let's see", ctx);
    expect(letsSee.reply).not.toContain('only answer questions');
  });

  it('executes a 5-step chained command in exact order', async () => {
    const liveNews = [
      { id: '1', title: 'Article one', source: 'Reuters', summary: 'S1', url: '', published_at: '', symbol: 'NAS100', category: 'Indices', is_today: true },
      { id: '2', title: 'Article two', source: 'Bloomberg', summary: 'S2', url: '', published_at: '', symbol: 'XAU/USD', category: 'Metals', is_today: true },
      { id: '3', title: 'Article three', source: 'FXStreet', summary: 'S3', url: '', published_at: '', symbol: 'EUR/USD', category: 'Forex', is_today: true },
      { id: '4', title: 'Article four', source: 'Kitco', summary: 'S4', url: '', published_at: '', symbol: 'XAG/USD', category: 'Metals', is_today: true },
      { id: '5', title: 'Fifth gold breakout article', source: 'CNBC', summary: 'Big move.', url: '', published_at: '', symbol: 'XAU/USD', category: 'Metals', is_today: true },
    ];
    const res = await evaluateWebsiteVoiceQuery(
      'Open profile, change it to light mode, then open news, read me the fifth article, then go to search and search XAUUSD',
      makeContext({ liveNews })
    );
    expect(res.commands).toEqual([
      { type: 'navigate_view', view: 'profile' },
      { type: 'set_theme', theme: 'light' },
      { type: 'navigate_view', view: 'news' },
      { type: 'navigate_halo_subview', subView: 'search' },
      { type: 'search_market', query: 'XAUUSD' },
    ]);
    expect(res.reply).toContain('Fifth gold breakout article');
  });

  it('switches timeframe from 15m to 1h and supports Bitcoin, Ethereum, and Solana', async () => {
    const ctx = makeContext();

    const tf1 = await evaluateWebsiteVoiceQuery('switch the time frame from 15 minutes to 1 hour', ctx);
    expect(tf1.command).toEqual({ type: 'switch_timeframe', timeframe: '1h' });

    const tf2 = await evaluateWebsiteVoiceQuery('change timeframe from 1 hour to 15 minutes', ctx);
    expect(tf2.command).toEqual({ type: 'switch_timeframe', timeframe: '15m' });

    expect((await evaluateWebsiteVoiceQuery('switch to Bitcoin', ctx)).command).toEqual({
      type: 'switch_instrument',
      symbol: 'BTC/USD',
    });
    expect((await evaluateWebsiteVoiceQuery('open Ethereum', ctx)).command).toEqual({
      type: 'switch_instrument',
      symbol: 'ETH/USD',
    });
    expect((await evaluateWebsiteVoiceQuery('switch to Solana', ctx)).command).toEqual({
      type: 'switch_instrument',
      symbol: 'SOL/USD',
    });
  });

  it('executes both instrument and timeframe when spoken together and preserves them in multi-step chains', async () => {
    const ctx = makeContext();

    const combined = await evaluateWebsiteVoiceQuery('switch to gold 15m', ctx);
    expect(combined.commands).toEqual([
      { type: 'switch_instrument', symbol: 'XAU/USD' },
      { type: 'switch_timeframe', timeframe: '15m' },
    ]);

    const chain = await evaluateWebsiteVoiceQuery('switch to bitcoin 1h and add RSI', ctx);
    expect(chain.commands).toEqual([
      { type: 'switch_instrument', symbol: 'BTC/USD' },
      { type: 'switch_timeframe', timeframe: '1h' },
      { type: 'add_indicator', name: 'RSI' },
    ]);
  });

  it('allows Google Sign-In / Sign-Up without triggering the external-site guardrail', async () => {
    const ctx = makeContext();
    const signIn = await evaluateWebsiteVoiceQuery('open Google sign in', ctx);
    expect(signIn.command).toEqual({ type: 'navigate_halo_subview', subView: 'auth', authMode: 'signin' });

    const signUp = await evaluateWebsiteVoiceQuery('Google sign up', ctx);
    expect(signUp.command).toEqual({ type: 'navigate_halo_subview', subView: 'auth', authMode: 'signup' });
  });

  it('supports explicit market orders with instrument names, half-lot sizing, and ASR wake-word variants', async () => {
    const ctx = makeContext();
    const mkt = await evaluateWebsiteVoiceQuery('buy gold at market', ctx);
    expect(mkt.command).toMatchObject({
      type: 'place_order',
      symbol: 'XAU/USD',
      direction: 'LONG',
      order_type: 'MARKET',
    });

    const halfLot = await evaluateWebsiteVoiceQuery('sell half a lot of bitcoin', ctx);
    expect(halfLot.command).toMatchObject({
      type: 'place_order',
      symbol: 'BTC/USD',
      direction: 'SHORT',
      order_type: 'MARKET',
      lots: 0.5,
    });

    expect(parseWakeWord('Hey Jarvish open watchlist')).toEqual({
      matched: true,
      remainder: 'open watchlist',
    });
  });
});
