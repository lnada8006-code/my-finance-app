require('dotenv').config();
const express = require('express');
const session = require('express-session');
const passport = require('passport');
const YandexStrategy = require('passport-yandex').Strategy;
const pool = require('./db'); // Теперь это PostgreSQL pool

const app = express();
app.use(express.static('.'));
app.use(express.urlencoded({ extended: true }));

app.use(session({
  secret: 'временный_секрет_поменяем_позже',
  resave: false,
  saveUninitialized: false
}));
app.use(passport.initialize());
app.use(passport.session());

// ===== СТРАТЕГИЯ АВТОРИЗАЦИИ =====
passport.use(new YandexStrategy({
    clientID: process.env.YANDEX_CLIENT_ID,
    clientSecret: process.env.YANDEX_CLIENT_SECRET,
    callbackURL: process.env.YANDEX_CALLBACK_URL || 'http://localhost:3000/auth/callback'
  },
  async function(accessToken, refreshToken, profile, done) {
    try {
      const yandexId = profile.id;
      const displayName = profile.displayName || profile.username || 'Друг';
      const email = profile.emails && profile.emails[0] ? profile.emails[0].value : null;
      // Пытаемся получить аватар из разных возможных мест
      let avatarUrl = null;
      if (profile._json && profile._json.default_avatar_id) {
        avatarUrl = 'https://avatars.yandex.net/get-yapic/' + profile._json.default_avatar_id + '/islands-200';
      } else if (profile.photos && profile.photos[0]) {
        avatarUrl = profile.photos[0].value;
      }

      // Ищем пользователя
            let result = await pool.query('SELECT * FROM users WHERE yandex_id = $1', [yandexId]);
      let user = result.rows[0];

      if (user) {
        // Обновляем данные, включая аватар
        await pool.query('UPDATE users SET display_name = $1, email = $2, avatar_url = $3 WHERE yandex_id = $4',
          [displayName, email, avatarUrl, yandexId]);
        result = await pool.query('SELECT * FROM users WHERE yandex_id = $1', [yandexId]);
        user = result.rows[0];
      } else {
        // Создаём нового с аватаром
        result = await pool.query(
          'INSERT INTO users (yandex_id, display_name, email, avatar_url) VALUES ($1, $2, $3, $4) RETURNING *',
          [yandexId, displayName, email, avatarUrl]
        );
        user = result.rows[0];
      }
            // Создаём базовые категории для нового пользователя, если их нет
      const catCheck = await pool.query('SELECT COUNT(*) as c FROM categories WHERE user_id = $1', [user.id]);
      if (parseInt(catCheck.rows[0].c) === 0) {
        const defaultIncome = ['Задаток', 'Оплата от заказчика', 'Прочее поступление'];
        const defaultExpense = ['Зарплата работникам', 'Закупка материалов', 'Закупка оборудования', 'Налоги', 'Прочие расходы'];
        for (const name of defaultIncome) {
          await pool.query('INSERT INTO categories (user_id, name, type) VALUES ($1, $2, $3)', [user.id, name, 'income']);
        }
        for (const name of defaultExpense) {
          await pool.query('INSERT INTO categories (user_id, name, type) VALUES ($1, $2, $3)', [user.id, name, 'expense']);
        }
      }
      return done(null, user);
    } catch (err) {
      return done(err);
    }
  }
));

passport.serializeUser((user, done) => done(null, user.id));
passport.deserializeUser(async (id, done) => {
  try {
    const result = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
    done(null, result.rows[0]);
  } catch (err) {
    done(err);
  }
});

// ===== ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ =====
async function getAccountStats(account) {
  const paidResult = await pool.query(
    'SELECT COALESCE(SUM(amount),0) as s FROM transactions WHERE account_id = $1 AND amount > 0',
    [account.id]
  );
  const expenseResult = await pool.query(
    'SELECT COALESCE(SUM(amount),0) as s FROM transactions WHERE account_id = $1 AND amount < 0',
    [account.id]
  );

  const paid = parseFloat(paidResult.rows[0].s);
  const expense = parseFloat(expenseResult.rows[0].s);
  const expenseAbs = Math.abs(expense);
  const contract = account.contract_amount || 0;
  const debt = contract - paid;
  const profit = paid - expenseAbs;
  const projectedProfit = contract - expenseAbs;
  return { contract, paid, expense: expenseAbs, debt, profit, projectedProfit };
}

function typeIcon(type) {
  const map = {
    'заказ': '🏗️',
    'недвижимость': '🏠',
    'транспорт': '🚗',
    'оборудование': '📦',
    'другое': '📁'
  };
  return map[type] || '📁';
}

const COMMON_STYLES = `
  :root {
    --primary: #FC3F1D;
    --bg: #121212;          /* Темный фон */
    --card: #1e1e1e;        /* Фон карточек */
    --text: #e5e7eb;        /* Светлый текст */
    --muted: #9ca3af;       /* Серый текст */
    --border: #333333;      /* Темные границы */
    --success: #10b981;
    --danger: #ef4444;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    background: var(--bg);
    color: var(--text);
    padding: 20px 16px 80px; /* Отступ снизу для кнопки FAB */
    max-width: 520px;
    margin-left: auto;
    margin-right: auto;
  }
  h2 { font-size: 22px; margin: 0; }
  h3 { font-size: 16px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.5px; margin: 20px 0 10px; }
  a { color: var(--primary); text-decoration: none; }
  .card { background: var(--card); border-radius: 16px; padding: 16px; box-shadow: 0 2px 8px rgba(0,0,0,0.2); }
  .row { display: flex; justify-content: space-between; align-items: center; }
  .muted { color: var(--muted); font-size: 13px; }
  .money { font-weight: 700; }
  .positive { color: var(--success); }
  .negative { color: var(--danger); }
  input, select, button {
    font-family: inherit;
    font-size: 15px;
  }
  input, select {
    width: 100%;
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: #2a2a2a; /* Темный фон полей */
    color: var(--text);
    outline: none;
    transition: border 0.15s;
  }
  input:focus, select:focus { border-color: var(--primary); }
  button {
    padding: 14px;
    background: var(--primary);
    color: white;
    border: none;
    border-radius: 12px;
    font-size: 16px;
    font-weight: 600;
    cursor: pointer;
    transition: opacity 0.15s;
  }
  button:hover { opacity: 0.9; }
  .form-col { display: flex; flex-direction: column; gap: 10px; }
  .card-link {
    display: block;
    background: var(--card);
    border-radius: 16px;
    padding: 16px;
    margin-bottom: 12px;
    text-decoration: none;
    color: inherit;
    box-shadow: 0 2px 8px rgba(0,0,0,0.2);
    transition: transform 0.1s, box-shadow 0.15s;
  }
  .card-link:hover { transform: translateY(-1px); box-shadow: 0 4px 12px rgba(0,0,0,0.3); }
  .icon-circle {
    width: 44px;
    height: 44px;
    border-radius: 12px;
    background: #2a2a2a;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 22px;
    flex-shrink: 0;
  }
  .badge {
    display: inline-block;
    font-size: 12px;
    padding: 3px 8px;
    border-radius: 8px;
    font-weight: 600;
  }
  .badge-danger { background: #7f1d1d; color: #fecaca; }
  .badge-success { background: #064e3b; color: #a7f3d0; }

  /* Кнопка FAB (плюс) */
  .fab {
    position: fixed;
    bottom: 24px;
    right: 24px;
    width: 56px;
    height: 56px;
    border-radius: 50%;
    background: var(--primary);
    color: white;
    font-size: 32px;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 4px 12px rgba(252, 63, 29, 0.4);
    cursor: pointer;
    border: none;
    z-index: 1000;
  }
  .fab:hover { opacity: 0.9; }

  /* Модальное окно */
  .modal-overlay {
    display: none;
    position: fixed;
    top: 0; left: 0; width: 100%; height: 100%;
    background: rgba(0,0,0,0.8);
    z-index: 1001;
    align-items: center;
    justify-content: center;
  }
  .modal-content {
    background: var(--card);
    border-radius: 16px;
    padding: 20px;
    width: 90%;
    max-width: 400px;
    box-shadow: 0 10px 25px rgba(0,0,0,0.5);
  }
      /* Кнопки калькулятора */
  .calc-btn, .calc-op {
    padding: 14px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: #2a2a2a;
    color: var(--text);
    font-size: 18px;
    font-weight: 600;
    cursor: pointer;
    transition: opacity 0.15s;
  }
  .calc-btn:hover, .calc-op:hover { opacity: 0.85; }
  .calc-op {
    background: #223a22;
    color: #b7f7b7;
  }
  /* Кастомный селект */
  .custom-select {
    position: relative;
    width: 100%;
  }
  .custom-select-trigger {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 12px 14px;
    background: #2a2a2a;
    border: 1px solid var(--border);
    border-radius: 12px;
    color: var(--text);
    cursor: pointer;
    font-size: 15px;
  }
  .custom-select-trigger:hover { border-color: var(--primary); }
  .custom-select-arrow { font-size: 10px; color: var(--muted); }
  .custom-select-options {
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    margin-top: 4px;
    max-height: 200px;
    overflow-y: auto;
    z-index: 1003;
    box-shadow: 0 4px 12px rgba(0,0,0,0.3);
  }
  .custom-select-option {
    padding: 12px 14px;
    cursor: pointer;
    color: var(--text);
    font-size: 15px;
    border-bottom: 1px solid var(--border);
  }
  .custom-select-option:last-child { border-bottom: none; }
  .custom-select-option:hover { background: var(--primary); color: white; }
  `;

// ===== ГЛАВНАЯ =====
app.get('/', async (req, res) => {
    if (!req.user) {
    return res.send(`
      <!DOCTYPE html>
      <html><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="manifest" href="/manifest.json">
      <meta name="theme-color" content="#121212">
      <title>Вход — Учёт объектов</title>
      <style>
        * { box-sizing: border-box; }
        body {
          margin: 0;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
          /* Фон: своя картинка. */
          background: linear-gradient(rgba(0, 0, 0, 0.6), rgba(0, 0, 0, 0.8)), url('/login-bg.jpg') no-repeat center center fixed;          background-size: cover;
          min-height: 100vh;
          display: flex;
          flex-direction: column;
          justify-content: center;
          align-items: center;
          padding: 20px;
          text-align: center;
          color: white;
        }
        .login-container {
          max-width: 400px;
          width: 100%;
        }
        .logo {
          font-size: 64px;
          margin-bottom: 20px;
          filter: drop-shadow(0 4px 6px rgba(0,0,0,0.5));
        }
        h1 {
          font-size: 28px;
          margin: 0 0 10px;
          text-shadow: 0 2px 4px rgba(0,0,0,0.7);
        }
        p.subtitle {
          font-size: 16px;
          opacity: 0.9;
          margin: 0 0 40px;
          text-shadow: 0 1px 2px rgba(0,0,0,0.7);
        }
        .auth-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 12px;
          width: 100%;
          padding: 18px 24px;
          background: #FC3F1D;
          color: white;
          text-decoration: none;
          border-radius: 16px;
          font-weight: 700;
          font-size: 20px;
          box-shadow: 0 8px 20px rgba(252, 63, 29, 0.4);
          transition: transform 0.1s, box-shadow 0.15s;
        }
        .auth-btn:hover { transform: translateY(-2px); box-shadow: 0 12px 24px rgba(252, 63, 29, 0.5); }
        .auth-btn:active { transform: translateY(0); }
        .auth-btn img { height: 24px; }
      </style>
      </head>
      <body>
        <div class="login-container">
          <h1>Учёт объектов</h1>
          <p class="subtitle">Монтаж слаботочных систем</p>
          <a href="/auth/yandex" class="auth-btn">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="white" xmlns="http://www.w3.org/2000/svg"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z"/><path d="M12 6c-3.31 0-6 2.69-6 6s2.69 6 6 6 6-2.69 6-6-2.69-6-6-6zm0 10c-2.21 0-4-1.79-4-4s1.79-4 4-4 4 1.79 4 4-1.79 4-4 4z"/></svg>
            Войти через Яндекс
          </a>
        </div>
      </body></html>
    `);
  }

  try {
    const accountsResult = await pool.query(
      'SELECT * FROM accounts WHERE user_id = $1 ORDER BY id DESC',
      [req.user.id]
    );
    const accounts = accountsResult.rows;

    const accountsData = [];

    for (const a of accounts) {
      const s = await getAccountStats(a);
      // Заработано: если долг закрыт — фактическая прибыль, иначе — потенциальная
      const earned = s.debt <= 0 ? s.profit : s.projectedProfit;
      accountsData.push({
        id: a.id,
        name: a.name,
        type: a.type || 'другое',
        contract: s.contract,
        paid: s.paid,
        expense: s.expense,
        debt: s.debt,
        earned: earned,
        debtClosed: s.debt <= 0,
        icon: typeIcon(a.type)
      });
    }

    res.send(`
      <!DOCTYPE html>
      <html><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="manifest" href="/manifest.json">
      <meta name="theme-color" content="#121212">
      <title>Мои объекты</title><script src="https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js"></script></head>
      <body>
        <style>${COMMON_STYLES}</style>

        <div class="row" style="margin-bottom:8px; position: sticky; top: 0; z-index: 100; background: var(--bg); padding: 10px 0;">
          <div class="row" style="gap:12px; cursor:pointer;" onclick="toggleSidebar()">
                        ${req.user.avatar_url 
              ? `<img src="${req.user.avatar_url}" alt="avatar" style="width:42px; height:42px; border-radius:50%; object-fit:cover;">`
              : `<div style="width:42px; height:42px; border-radius:50%; background:var(--primary); color:white; display:flex; align-items:center; justify-content:center; font-weight:700; font-size:18px;">${(req.user.display_name || 'Д').charAt(0).toUpperCase()}</div>`
            }
            <div>
              <div style="font-weight:600;">${req.user.display_name}</div>
              <div class="muted" style="font-size:12px;">${req.user.email || ''}</div>
            </div>
          </div>
        </div>

        <!-- БОКОВОЕ МЕНЮ -->
        <div id="sidebarOverlay" style="display:none; position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.5); z-index:1001;" onclick="toggleSidebar()"></div>
        <div id="sidebar" style="position:fixed; top:0; left:-280px; width:280px; height:100%; background:var(--card); color:var(--text); z-index:1002; transition:left 0.3s; box-shadow:2px 0 10px rgba(0,0,0,0.1); padding:20px; box-sizing:border-box;">
          <div class="row" style="margin-bottom:30px;">
            <div style="font-weight:600;">Меню</div>
            <button onclick="toggleSidebar()" style="background:none; border:none; font-size:24px; cursor:pointer; color:var(--muted);">✕</button>
          </div>
          <div class="row" style="gap:12px; margin-bottom:30px;">
            <div style="width:42px; height:42px; border-radius:50%; background:var(--primary); color:white; display:flex; align-items:center; justify-content:center; font-weight:700; font-size:18px;">
              ${(req.user.display_name || 'Д').charAt(0).toUpperCase()}
            </div>
            <div>
              <div style="font-weight:600;">${req.user.display_name}</div>
              <div class="muted" style="font-size:12px;">${req.user.email || ''}</div>
            </div>
          </div>
          <a href="/settings" style="display:block; padding:12px 0; color:var(--text); text-decoration:none; border-bottom:1px solid var(--border);">⚙️ Настройки</a>
          <a href="/shops" style="display:block; padding:12px 0; color:var(--text); text-decoration:none; border-bottom:1px solid var(--border);">🏪 Магазины</a>
          <a href="/logout" style="display:block; padding:12px 0; color:var(--danger); text-decoration:none;">🚪 Выйти</a>
        </div>

                <!-- FAB-меню -->
<div id="fabMenu" style="position:fixed; bottom:90px; right:24px; display:none; flex-direction:column; gap:12px; z-index:1000;">
  <button onclick="openCreateModal(); toggleFabMenu();" style="width:56px; height:56px; border-radius:50%; background:var(--card); color:var(--text); border:1px solid var(--border); font-size:12px; cursor:pointer; display:flex; flex-direction:column; align-items:center; justify-content:center; box-shadow:0 4px 12px rgba(0,0,0,0.3);">
    📁
    <span style="font-size:10px; margin-top:2px;">Объект</span>
  </button>
  <button onclick="openQuickTx(); toggleFabMenu();" style="width:56px; height:56px; border-radius:50%; background:var(--primary); color:white; border:none; font-size:12px; cursor:pointer; display:flex; flex-direction:column; align-items:center; justify-content:center; box-shadow:0 4px 12px rgba(252,63,29,0.4);">
    ➕
    <span style="font-size:10px; margin-top:2px;">Операция</span>
  </button>
</div>

<button class="fab" onclick="toggleFabMenu()">
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <line x1="12" y1="5" x2="12" y2="19"></line>
    <line x1="5" y1="12" x2="19" y2="12"></line>
  </svg>
</button>

        <!-- Модальное окно создания объекта -->
        <div id="createModal" class="modal-overlay">
          <div class="modal-content">
            <div class="row" style="margin-bottom:16px;">
              <h3 style="margin:0; color:var(--text);">Новый объект</h3>
              <button onclick="closeCreateModal()" style="background:none; border:none; color:var(--muted); font-size:24px; cursor:pointer;">✕</button>
            </div>
            <form method="POST" action="/accounts" class="form-col">
              <input name="name" placeholder="Название (например, Владимировка)" required>
              <select name="type">
                <option value="заказ">🏗️ Заказ / подряд</option>
                <option value="недвижимость">🏠 Недвижимость</option>
                <option value="транспорт">🚗 Транспорт</option>
                <option value="оборудование">📦 Оборудование</option>
                <option value="другое">📁 Другое</option>
              </select>
              <input name="contract_amount" type="number" step="0.01" min="0" placeholder="Сумма договора, ₽">
              <button type="submit">Создать</button>
            </form>
          </div>
        </div>

        <script>
          function openCreateModal() {
            document.getElementById('createModal').style.display = 'flex';
          }
          function closeCreateModal() {
            document.getElementById('createModal').style.display = 'none';
          }
        </script>

        <h3>Мои объекты</h3>

                <div class="card" style="margin-bottom:14px; display:flex; flex-direction:column; gap:6px; position: sticky; top: 62px; z-index: 99; padding: 10px;">
          <input id="searchInput" placeholder="🔍 Поиск по названию..." oninput="renderAccounts()" style="padding: 8px 12px; font-size: 14px;">
          <div style="display:flex; gap:6px; align-items:center;">
            <select id="sortSelect" onchange="renderAccounts()" style="flex:1; padding: 8px 12px; font-size: 14px;">
              <option value="date">По дате (новые сверху)</option>
              <option value="name">По названию (А–Я)</option>
              <option value="contract">По сумме договора</option>
              <option value="debt">По долгу (большие сверху)</option>
              <option value="earned">По заработку</option>
            </select>
            <label style="display:flex; align-items:center; gap:4px; font-size:12px; color:var(--muted); white-space:nowrap;">
              <input type="checkbox" id="hidePaidCheck" onchange="renderAccounts()" style="width:auto;"> Скрыть оплаченные
            </label>
          </div>
        </div>

        <div id="accountsList"></div>

<!-- БЫСТРАЯ ОПЕРАЦИЯ -->
<div id="quickTxModal" class="modal-overlay" style="display:none;">
  <div class="modal-content" style="max-width:420px; padding:16px;">
    <div class="row" style="margin-bottom:12px;">
      <button type="button" onclick="closeQuickTx()" style="background:none; border:none; color:var(--muted); font-size:15px; cursor:pointer;">Отмена</button>
      <div style="font-weight:600;">Новая операция</div>
      <button type="button" onclick="saveQuickTx()" style="background:none; border:none; color:var(--primary); font-size:15px; cursor:pointer; font-weight:600;">Сохранить</button>
    </div>

    <div style="display:flex; gap:8px; margin-bottom:12px;">
      <button type="button" id="qtKindExpense" onclick="setQuickKind('expense')" style="flex:1; padding:10px; border-radius:10px; border:1px solid var(--border); background:var(--primary); color:white; font-weight:600; cursor:pointer;">Расход</button>
      <button type="button" id="qtKindIncome" onclick="setQuickKind('income')" style="flex:1; padding:10px; border-radius:10px; border:1px solid var(--border); background:#2a2a2a; color:var(--text); font-weight:600; cursor:pointer;">Доход</button>
    </div>

    <div style="text-align:center; margin:10px 0 12px; overflow:hidden;">
  <div id="qtExpr" style="font-size:14px; color:var(--muted); min-height:18px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">&nbsp;</div>
  <div id="qtDisplay" style="font-size:40px; font-weight:700; color:#ff9b85; min-height:48px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">0</div>
</div>

    <!-- Кнопка сканирования чека -->
        <div style="text-align:center; margin-bottom:12px;">
      <button type="button" id="qrScanBtn" onclick="toggleQrScan()" style="padding:10px 20px; background:#223a22; color:#b7f7b7; border:none; border-radius:10px; font-size:14px; cursor:pointer;">
        📷 Сканировать чек
      </button>
    </div>
    <!-- Контейнер для камеры -->
    <div id="qrReader" style="display:none; width:100%; max-width:300px; margin:0 auto 12px;"></div>

    <div class="form-col" style="gap:8px; margin-bottom:12px;">
      <!-- Кастомный селект объекта -->
      <div class="custom-select" id="qtAccountSelect">
        <div class="custom-select-trigger" onclick="toggleCustomSelect('qtAccountSelect')">
          <span id="qtAccountLabel">Выберите объект...</span>
          <span class="custom-select-arrow">▼</span>
        </div>
        <div class="custom-select-options" id="qtAccountOptions" style="display:none;"></div>
      </div>
      <input type="hidden" id="qtAccount" value="">

      <!-- Кастомный селект категории -->
      <div class="custom-select" id="qtCategorySelect">
        <div class="custom-select-trigger" onclick="toggleCustomSelect('qtCategorySelect')">
          <span id="qtCategoryLabel">Выберите категорию...</span>
          <span class="custom-select-arrow">▼</span>
        </div>
        <div class="custom-select-options" id="qtCategoryOptions" style="display:none;"></div>
      </div>
      <input type="hidden" id="qtCategory" value="">


            <!-- Автокомплит магазина / описания -->
      <div style="position:relative;">
        <input id="qtDescription" placeholder="Магазин / описание (необязательно)" autocomplete="off"
               oninput="filterShops()" onfocus="filterShops()"
               style="width:100%; padding:12px 14px; background:#2a2a2a; border:1px solid var(--border); border-radius:12px; color:var(--text); font-size:15px;">
        <div id="qtShopOptions" class="custom-select-options" style="display:none; max-height:200px; overflow-y:auto;"></div>
      </div>
      <input id="qtDate" type="date">
    </div>

    <!-- КАЛЬКУЛЯТОР -->
    <div style="display:grid; grid-template-columns:repeat(4,1fr); gap:6px;">
      <button type="button" onclick="calcKey('7')" class="calc-btn">7</button>
      <button type="button" onclick="calcKey('8')" class="calc-btn">8</button>
      <button type="button" onclick="calcKey('9')" class="calc-btn">9</button>
      <button type="button" onclick="calcKey('÷')" class="calc-op">÷</button>
      <button type="button" onclick="calcKey('4')" class="calc-btn">4</button>
      <button type="button" onclick="calcKey('5')" class="calc-btn">5</button>
      <button type="button" onclick="calcKey('6')" class="calc-btn">6</button>
      <button type="button" onclick="calcKey('×')" class="calc-op">×</button>
      <button type="button" onclick="calcKey('1')" class="calc-btn">1</button>
      <button type="button" onclick="calcKey('2')" class="calc-btn">2</button>
      <button type="button" onclick="calcKey('3')" class="calc-btn">3</button>
      <button type="button" onclick="calcKey('-')" class="calc-op">−</button>
      <button type="button" onclick="calcKey(',')" class="calc-btn">,</button>
      <button type="button" onclick="calcKey('0')" class="calc-btn">0</button>
      <button type="button" onclick="calcKey('←')" class="calc-btn">←</button>
      <button type="button" onclick="calcKey('+')" class="calc-op">+</button>
      <button type="button" onclick="calcKey('C')" class="calc-btn" style="grid-column:span 3;">C</button>
      <button type="button" onclick="calcKey('=')" class="calc-op">=</button>
    </div>
  </div>
</div>

        <script>
          const accountsData = ${JSON.stringify(accountsData)};
          function formatMoney(n) { return n.toLocaleString('ru-RU') + ' ₽'; }

          function renderAccounts() {
            const search = document.getElementById('searchInput').value.toLowerCase().trim();
            const sort = document.getElementById('sortSelect').value;
            const hidePaid = document.getElementById('hidePaidCheck').checked;

            let list = accountsData.slice();
            if (search) list = list.filter(a => a.name.toLowerCase().includes(search));
            if (hidePaid) list = list.filter(a => a.debt > 0);

            if (sort === 'debt') list.sort((a, b) => b.debt - a.debt);
            else if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
            else if (sort === 'contract') list.sort((a, b) => b.contract - a.contract);
            else if (sort === 'earned') list.sort((a, b) => b.earned - a.earned);

            const container = document.getElementById('accountsList');
            if (list.length === 0) {
              container.innerHTML = '<div class="card" style="text-align:center; color:var(--muted);">Ничего не найдено</div>';
              return;
            }

            container.innerHTML = list.map(a => {
              const badge = a.debt > 0
                ? '<span class="badge badge-danger">Долг: ' + formatMoney(a.debt) + '</span>'
                : (a.debt < 0
                    ? '<span class="badge badge-success">Переплата: ' + formatMoney(Math.abs(a.debt)) + '</span>'
                    : '<span class="badge badge-success">Оплачено ✓</span>');

              return '<a href="/accounts/' + a.id + '" class="card-link">' +
                '<div class="row" style="gap:12px; align-items:flex-start;">' +
                  '<div class="row" style="gap:12px; align-items:center; flex:1; min-width:0;">' +
                    '<div class="icon-circle">' + a.icon + '</div>' +
                    '<div style="min-width:0;">' +
                      '<div style="font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">' + a.name + '</div>' +
                      '<div class="muted" style="font-size:12px;">' + a.type + '</div>' +
                    '</div>' +
                  '</div>' +
                  '<div style="text-align:right; flex-shrink:0;">' + badge + '</div>' +
                '</div>' +
                '<div style="display:grid; grid-template-columns:1fr 1fr; gap:6px 12px; margin-top:10px; padding-top:10px; border-top:1px solid var(--border); font-size:13px;">' +
                  '<div><span class="muted">Договор:</span> <span class="money">' + formatMoney(a.contract) + '</span></div>' +
                  '<div><span class="muted">Оплачено:</span> <span class="money positive">' + formatMoney(a.paid) + '</span></div>' +
                  '<div><span class="muted">Потрачено:</span> <span class="money negative">' + formatMoney(a.expense) + '</span></div>' +
                  '<div><span class="muted">' + (a.debtClosed ? 'Заработано:' : 'Заработаете:') + '</span> <span class="money ' + (a.earned >= 0 ? 'positive' : 'negative') + '">' + formatMoney(a.earned) + '</span></div>' +
                '</div>' +
              '</a>';
            }).join('');
          }
          renderAccounts();
                  function toggleSidebar() {
          const sidebar = document.getElementById('sidebar');
          const overlay = document.getElementById('sidebarOverlay');
          if (sidebar.style.left === '0px' || sidebar.style.left === '') {
            sidebar.style.left = '-280px';
            overlay.style.display = 'none';
          } else {
            sidebar.style.left = '0px';
            overlay.style.display = 'block';
          }
        }
                  function toggleFabMenu() {
          const menu = document.getElementById('fabMenu');
          if (menu.style.display === 'flex') {
            menu.style.display = 'none';
          } else {
            menu.style.display = 'flex';
          }
        }
                  // ===== БЫСТРАЯ ОПЕРАЦИЯ =====
        let qtKind = 'expense';
        let qtExpr = '';
        let qtDisplay = '0';

        function openQuickTx() {
          qtKind = 'expense';
          qtExpr = '';
          qtDisplay = '0';
          document.getElementById('qtDisplay').textContent = '0';
          const exprEl = document.getElementById('qtExpr');
          if (exprEl) exprEl.textContent = '\u00A0';
          document.getElementById('qtDescription').value = '';
          document.getElementById('qtDate').value = new Date().toISOString().slice(0,10);
                    loadShops();
                    const optionsContainer = document.getElementById('qtAccountOptions');
          optionsContainer.innerHTML = accountsData.map(function(a) {
            return '<div class="custom-select-option" onclick="selectCustomOption(&quot;qtAccountSelect&quot;, ' + a.id + ', &quot;' + a.name.replace(/"/g, '&quot;') + '&quot;)">' + a.name + '</div>';
          }).join('');
          document.getElementById('qtAccountLabel').textContent = 'Выберите объект...';
          document.getElementById('qtAccount').value = '';
          document.getElementById('qtCategoryLabel').textContent = 'Выберите категорию...';
          document.getElementById('qtCategory').value = '';
          setQuickKind('expense');
          document.getElementById('quickTxModal').style.display = 'flex';
        }

        function closeQuickTx() {
          document.getElementById('quickTxModal').style.display = 'none';
        }

        function setQuickKind(kind) {
          qtKind = kind;
          document.getElementById('qtKindExpense').style.background = kind === 'expense' ? 'var(--primary)' : '#2a2a2a';
          document.getElementById('qtKindExpense').style.color = kind === 'expense' ? 'white' : 'var(--text)';
          document.getElementById('qtKindIncome').style.background = kind === 'income' ? 'var(--primary)' : '#2a2a2a';
          document.getElementById('qtKindIncome').style.color = kind === 'income' ? 'white' : 'var(--text)';
          loadCategoriesForQuick();
        }

        function onQuickAccountChange() {
          const val = document.getElementById('qtAccount').value;
          if (val) loadCategoriesForQuick();
        }

        async function loadCategoriesForQuick() {
          try {
            const res = await fetch('/api/categories?type=' + qtKind);
            const data = await res.json();
            const optionsContainer = document.getElementById('qtCategoryOptions');
            optionsContainer.innerHTML = data.map(function(c) {
              return '<div class="custom-select-option" onclick="selectCustomOption(&quot;qtCategorySelect&quot;, &quot;' + c.replace(/"/g, '&quot;') + '&quot;, &quot;' + c.replace(/"/g, '&quot;') + '&quot;)">' + c + '</div>';
            }).join('');
          } catch (e) {
            console.error(e);
          }
        }

        // ===== КАЛЬКУЛЯТОР =====
       function calcKey(key) {
  if (key === 'C') {
    qtExpr = '';
    updateCalcDisplay('0', '');
    return;
  }

  if (key === '←') {
    qtExpr = qtExpr.slice(0, -1);
    const res = evalExprSafe(qtExpr);
    updateCalcDisplay(res, qtExpr);
    return;
  }

  if (key === '=') {
    const res = evalExprSafe(qtExpr);
    qtExpr = res;
    updateCalcDisplay(res, '');
    return;
  }

  if (key === ',') {
    const parts = qtExpr.split(/[\+\-\×\÷]/);
    const last = parts[parts.length - 1];
    if (!last.includes(',')) {
      qtExpr += (last === '' ? '0,' : ',');
    }
    updateCalcDisplay(evalExprSafe(qtExpr), qtExpr);
    return;
  }

  if ('+-×÷'.includes(key)) {
    if (qtExpr === '') qtExpr = '0';
    const lastChar = qtExpr.slice(-1);
    if ('+-×÷'.includes(lastChar)) {
      qtExpr = qtExpr.slice(0, -1) + key;
    } else {
      qtExpr += key;
    }
    updateCalcDisplay(evalExprSafe(qtExpr), qtExpr);
    return;
  }

      // Цифры
  const parts = qtExpr.split(/[\+\-\×\÷]/);
  let last = parts[parts.length - 1];

  if (last === '0' && key !== ',') {
    // заменяем 0 на цифру
    qtExpr = qtExpr.slice(0, -1) + key;
  } else if (last === '' && key === '0') {
    // если пусто и вводится 0 — добавляем 0
    qtExpr += '0';
  } else {
    qtExpr += key;
  }

  updateCalcDisplay(evalExprSafe(qtExpr), qtExpr);
}

function evalExprSafe(expr) {
  if (!expr) return '0';
  // Убираем операторы в конце вручную (без регулярки)
  while (expr.length > 0 && '+-×÷'.includes(expr[expr.length - 1])) {
    expr = expr.slice(0, -1);
  }
  if (expr === '') return '0';

  // Заменяем запятую на точку, × на *, ÷ на /
  expr = expr.split(',').join('.').split('×').join('*').split('÷').join('/');

  // Разбиваем на числа и операторы
  const tokens = [];
  let num = '';
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if ('0123456789.'.includes(ch)) {
      num += ch;
    } else if ('+-*/'.includes(ch)) {
      if (num !== '') { tokens.push(num); num = ''; }
      tokens.push(ch);
    }
  }
  if (num !== '') tokens.push(num);
  if (tokens.length === 0) return '0';

  let result = parseFloat(tokens[0]);
  if (isNaN(result)) return '0';
  let i = 1;
  while (i < tokens.length) {
    const op = tokens[i], next = parseFloat(tokens[i + 1]);
    if (isNaN(next)) break;
    if (op === '*') { result *= next; i += 2; }
    else if (op === '/') { if (next === 0) return 'Ошибка'; result /= next; i += 2; }
    else if (op === '+') { result += next; i += 2; }
    else if (op === '-') { result -= next; i += 2; }
    else break;
  }
  if (!isFinite(result)) return 'Ошибка';
  return String(Math.round(result * 100) / 100).replace('.', ',');
}

// Обновляет оба поля: верхнее (выражение) и нижнее (результат)
function updateCalcDisplay(result, expr) {
  const exprEl = document.getElementById('qtExpr');
  const dispEl = document.getElementById('qtDisplay');
  if (exprEl) exprEl.textContent = expr || '\u00A0';
  if (dispEl) dispEl.textContent = result || '0';
  qtDisplay = result || '0';
}

        async function saveQuickTx() {
          const amount = parseFloat(qtDisplay.replace(',', '.'));
          if (isNaN(amount) || amount <= 0) { alert('Введите сумму'); return; }

          const accountId = document.getElementById('qtAccount').value;
          if (!accountId) { alert('Выберите объект'); return; }

          const category = document.getElementById('qtCategory').value;
          const description = document.getElementById('qtDescription').value.trim();
          const date = document.getElementById('qtDate').value || new Date().toISOString().slice(0,10);

          const res = await fetch('/accounts/' + accountId + '/transactions', {
            method: 'POST',
            headers: {'Content-Type':'application/x-www-form-urlencoded'},
            body: new URLSearchParams({ kind: qtKind, category, amount, description, date })
          });
          if (!res.ok) { alert('Ошибка сохранения'); return; }

          closeQuickTx();
          await refreshAccounts();
        }

        async function refreshAccounts() {
          const res = await fetch('/api/accounts');
          const data = await res.json();
          accountsData.length = 0;
          data.forEach(a => accountsData.push(a));
          renderAccounts();
        }
                // ===== СКАНИРОВАНИЕ QR =====
        let qrScanner = null;
        let qrScanning = false;

        function toggleQrScan() {
          if (qrScanning) {
            stopQrScan();
          } else {
            startQrScan();
          }
        }

        function startQrScan() {
          const reader = document.getElementById('qrReader');
          const btn = document.getElementById('qrScanBtn');
          reader.style.display = 'block';
          btn.textContent = '⏹ Остановить сканирование';
          btn.style.background = '#552222';
          btn.style.color = '#f7b7b7';
          qrScanning = true;
          qrScanner = new Html5Qrcode("qrReader");
          qrScanner.start(
            { facingMode: "environment" },
            { fps: 10, qrbox: 250 },
            (decodedText) => {
              const params = new URLSearchParams(decodedText);
              const sum = parseFloat(params.get('s'));
              const dateStr = params.get('t');
              if (!isNaN(sum)) {
                qtExpr = String(sum).replace('.', ',');
                qtDisplay = String(sum).replace('.', ',');
                updateCalcDisplay(qtDisplay, qtDisplay);
              }
              if (dateStr) {
                const d = dateStr.slice(0, 4) + '-' + dateStr.slice(4, 6) + '-' + dateStr.slice(6, 8);
                document.getElementById('qtDate').value = d;
              }
              stopQrScan();
            },
            (error) => { /* игнорируем */ }
          ).catch(err => {
            alert('Ошибка камеры: ' + err);
            reader.style.display = 'none';
            btn.textContent = '📷 Сканировать чек';
            btn.style.background = '#223a22';
            btn.style.color = '#b7f7b7';
            qrScanning = false;
          });
        }

        function stopQrScan() {
          if (qrScanner) {
            qrScanner.stop().then(() => {
              qrScanner.clear();
              document.getElementById('qrReader').style.display = 'none';
              const btn = document.getElementById('qrScanBtn');
              btn.textContent = '📷 Сканировать чек';
              btn.style.background = '#223a22';
              btn.style.color = '#b7f7b7';
              qrScanner = null;
              qrScanning = false;
            });
          }
        }
                  // ===== АВТОКОМПЛИТ МАГАЗИНОВ =====
        let allShops = [];

        async function loadShops() {
          try {
            const res = await fetch('/api/shops');
            allShops = await res.json();
          } catch (e) {
            console.error(e);
          }
        }

        function filterShops() {
          const input = document.getElementById('qtDescription');
          const options = document.getElementById('qtShopOptions');
          const query = input.value.toLowerCase().trim();
          const filtered = query
            ? allShops.filter(s => s.name.toLowerCase().includes(query))
            : allShops;
          if (filtered.length === 0) {
            options.style.display = 'none';
            return;
          }
                    options.innerHTML = filtered.map(function(s) {
            return '<div class="custom-select-option" onclick="selectShop(&quot;' + s.name.replace(/"/g, '&quot;') + '&quot;)">' + s.name + '</div>';
          }).join('');
          options.style.display = 'block';
        }

        function selectShop(name) {
          document.getElementById('qtDescription').value = name;
          document.getElementById('qtShopOptions').style.display = 'none';
        }

        // Закрытие списка при клике вне поля
        document.addEventListener('click', function(e) {
          const input = document.getElementById('qtDescription');
          const options = document.getElementById('qtShopOptions');
          if (input && options && e.target !== input && !options.contains(e.target)) {
            options.style.display = 'none';
          }
        });
                        // ===== КАСТОМНЫЙ СЕЛЕКТ =====
        function toggleCustomSelect(id) {
          const select = document.getElementById(id);
          const options = select.querySelector('.custom-select-options');
          const isOpen = options.style.display === 'block';
          // Закрываем все открытые селекты
          document.querySelectorAll('.custom-select-options').forEach(el => el.style.display = 'none');
          if (!isOpen) {
            options.style.display = 'block';
          }
        }

        function selectCustomOption(selectId, value, label) {
          const select = document.getElementById(selectId);
          const trigger = select.querySelector('.custom-select-trigger');
          const labelEl = trigger.querySelector('span');
          labelEl.textContent = label;
          // Обновляем скрытый input
          const inputId = selectId.replace('Select', '');
          const hiddenInput = document.getElementById(inputId);
          if (hiddenInput) hiddenInput.value = value;
          // Закрываем список
          select.querySelector('.custom-select-options').style.display = 'none';
          // Если это выбор объекта — обновляем категории
          if (inputId === 'qtAccount') {
            onQuickAccountChange();
          }
        }

        // Закрытие селекта при клике вне его
        document.addEventListener('click', function(e) {
          if (!e.target.closest('.custom-select')) {
            document.querySelectorAll('.custom-select-options').forEach(el => el.style.display = 'none');
          }
        });
        </script>

                        <script>
          if ('serviceWorker' in navigator) {
            window.addEventListener('load', () => {
              navigator.serviceWorker.register('/sw.js')
                .then(reg => console.log('Service Worker зарегистрирован:', reg.scope))
                .catch(err => console.error('Ошибка регистрации Service Worker:', err));
            });
          }
        </script>
      </body></html>
    `);
  } catch (err) {
    console.error(err);
    res.status(500).send('Ошибка загрузки объектов');
  }
});

// ===== СТРАНИЦА ОБЪЕКТА =====
app.get('/accounts/:id', async (req, res) => {
  if (!req.user) return res.redirect('/');

  try {
    const accountResult = await pool.query(
      'SELECT * FROM accounts WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    const account = accountResult.rows[0];
    if (!account) return res.status(404).send('Объект не найден');

    const txResult = await pool.query(
      'SELECT * FROM transactions WHERE account_id = $1 ORDER BY date DESC, id DESC',
      [account.id]
    );
    const transactions = txResult.rows;
    const s = await getAccountStats(account);

    // Группировка расходов по категориям
    const categoriesResult = await pool.query(
      `SELECT category, SUM(amount) as total
       FROM transactions
       WHERE account_id = $1 AND amount < 0
       GROUP BY category
       ORDER BY total ASC`,
      [account.id]
    );
    const expenseCategories = categoriesResult.rows;

    // Формируем HTML для операций
        const txHtml = transactions.length
      ? transactions.map(x => {
          const c = x.amount >= 0 ? 'positive' : 'negative';
          const sign = x.amount > 0 ? '+' : '';
          const amountAbs = Math.abs(parseFloat(x.amount));
          return `
            <div class="row" style="padding:12px 0; border-bottom:1px solid var(--border);">
              <div>
                <div style="font-size:14px;">${x.description || 'Без описания'}</div>
                <div class="muted" style="font-size:12px;">${x.category || 'без категории'} • ${x.date}</div>
              </div>
              <div style="display:flex; align-items:center; gap:8px;">
                <div class="money ${c}">${sign}${parseFloat(x.amount).toLocaleString('ru-RU')} ₽</div>
                <button type="button"
                  onclick="openEditModal(${x.id}, ${x.amount >= 0 ? 'true' : 'false'}, '${(x.category || '').replace(/'/g, "\\'")}', ${amountAbs}, '${(x.description || '').replace(/'/g, "\\'")}', '${x.date || ''}')"
                  style="background:none; border:1px solid var(--border); color:var(--muted); font-size:14px; cursor:pointer; padding:6px 10px; border-radius:8px;"
                  title="Редактировать">
                  ✏️
                </button>
              </div>
            </div>
          `;
        }).join('')
      : '<div class="muted" style="text-align:center; padding:20px 0;">Операций пока нет</div>';
    // Блок расходов по категориям
    const categoriesHtml = expenseCategories.length
      ? expenseCategories.map(cat => `
          <div class="row" style="padding:8px 0; font-size:14px;">
            <span class="muted">${cat.category || 'Без категории'}</span>
            <span class="money negative">${Math.abs(parseFloat(cat.total)).toLocaleString('ru-RU')} ₽</span>
          </div>
        `).join('')
      : '<div class="muted" style="padding:8px 0; font-size:14px;">Расходов пока нет</div>';

    // Блок долга
    const debtBadge = s.debt > 0
      ? `<span class="badge badge-danger">Долг: ${s.debt.toLocaleString('ru-RU')} ₽</span>`
      : (s.debt < 0
          ? `<span class="badge badge-success">Переплата: ${Math.abs(s.debt).toLocaleString('ru-RU')} ₽</span>`
          : `<span class="badge badge-success">Оплачено полностью ✓</span>`);

    // Итог по объекту
    const finalProfit = s.debt <= 0 ? s.profit : s.projectedProfit;
    const finalLabel = s.debt <= 0 ? 'Вы заработали' : 'Вы заработаете (если всё оплатят)';
    const catsIncomeResult = await pool.query(
      'SELECT name FROM categories WHERE user_id = $1 AND type = $2 ORDER BY name',
      [req.user.id, 'income']
    );
    const catsExpenseResult = await pool.query(
      'SELECT name FROM categories WHERE user_id = $1 AND type = $2 ORDER BY name',
      [req.user.id, 'expense']
    );
    const catsIncome = catsIncomeResult.rows.map(r => r.name);
    const catsExpense = catsExpenseResult.rows.map(r => r.name);
    res.send(`
      <!DOCTYPE html>
      <html><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="manifest" href="/manifest.json">
      <meta name="theme-color" content="#121212">
      <title>${account.name}</title><script src="https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js"></script></head>
      <body>
        <style>${COMMON_STYLES}</style>

                <div class="row" style="margin-bottom:16px;">
          <a href="/">← Назад</a>
        </div>

              <div class="row" style="gap:12px; align-items:center; margin-bottom:20px; cursor:pointer;" onclick="openAccountModal()">
          <div class="icon-circle" style="width:52px; height:52px; font-size:26px;">${typeIcon(account.type)}</div>
          <div>
            <h2>${account.name}</h2>
            <div class="muted">${account.type || 'без типа'}</div>
          </div>
        </div>

        <!-- БЛОК ДОЛГА -->
        <div class="card" style="margin-bottom:14px;">
          <div class="muted" style="font-size:13px; margin-bottom:6px;">Долг заказчика</div>
          <div style="margin-bottom:14px;">${debtBadge}</div>
          <div class="row" style="padding-top:12px; border-top:1px solid var(--border); font-size:14px;">
            <span class="muted">Договор</span><span class="money">${s.contract.toLocaleString('ru-RU')} ₽</span>
          </div>
          <div class="row" style="margin-top:8px; font-size:14px;">
            <span class="muted">Оплачено</span><span class="money positive">${s.paid.toLocaleString('ru-RU')} ₽</span>
          </div>
        </div>

        <!-- ИТОГ ПО ОБЪЕКТУ -->
        <div style="background:linear-gradient(135deg,#FC3F1D,#ff6b4a); color:white; border-radius:16px; padding:20px; margin-bottom:16px; box-shadow:0 4px 12px rgba(252,63,29,0.2);">
          <div style="font-size:13px; opacity:0.9;">${finalLabel}</div>
          <div style="font-size:30px; font-weight:800; margin:4px 0;">${finalProfit.toLocaleString('ru-RU')} ₽</div>
          <div style="font-size:12px; opacity:0.9;">
            Договор ${s.contract.toLocaleString('ru-RU')} ₽ • Расходы ${s.expense.toLocaleString('ru-RU')} ₽
          </div>
        </div>

        <!-- РАСХОДЫ ПО КАТЕГОРИЯМ -->
        <div class="card" style="margin-bottom:20px;">
          <div class="muted" style="font-size:13px; margin-bottom:8px;">Расходы по категориям</div>
          ${categoriesHtml}
          <div class="row" style="margin-top:10px; padding-top:10px; border-top:1px solid var(--border); font-size:14px; font-weight:600;">
            <span>Итого расходов</span>
            <span class="money negative">${s.expense.toLocaleString('ru-RU')} ₽</span>
          </div>
        </div>

        <h3>Операции</h3>
        <div class="card" style="margin-bottom:20px;">${txHtml}</div>

        <!-- FAB для добавления операции -->
        <button class="fab" onclick="openQuickTxAccount()">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="12" y1="5" x2="12" y2="19"></line>
            <line x1="5" y1="12" x2="19" y2="12"></line>
          </svg>
        </button>

                <!-- БЫСТРАЯ ОПЕРАЦИЯ (для страницы объекта) -->
        <div id="quickTxModalAccount" class="modal-overlay" style="display:none;">
          <div class="modal-content" style="max-width:420px; padding:16px;">
            <div class="row" style="margin-bottom:12px;">
              <button type="button" onclick="closeQuickTxAccount()" style="background:none; border:none; color:var(--muted); font-size:15px; cursor:pointer;">Отмена</button>
              <div style="font-weight:600;">Новая операция</div>
              <button type="button" onclick="saveQuickTxAccount()" style="background:none; border:none; color:var(--primary); font-size:15px; cursor:pointer; font-weight:600;">Сохранить</button>
            </div>

            <div style="display:flex; gap:8px; margin-bottom:12px;">
              <button type="button" id="qtKindExpenseAccount" onclick="setQuickKindAccount('expense')" style="flex:1; padding:10px; border-radius:10px; border:1px solid var(--border); background:var(--primary); color:white; font-weight:600; cursor:pointer;">Расход</button>
              <button type="button" id="qtKindIncomeAccount" onclick="setQuickKindAccount('income')" style="flex:1; padding:10px; border-radius:10px; border:1px solid var(--border); background:#2a2a2a; color:var(--text); font-weight:600; cursor:pointer;">Доход</button>
            </div>

            <div style="text-align:center; margin:10px 0 12px; overflow:hidden;">
              <div id="qtExprAccount" style="font-size:14px; color:var(--muted); min-height:18px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">&nbsp;</div>
              <div id="qtDisplayAccount" style="font-size:40px; font-weight:700; color:#ff9b85; min-height:48px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">0</div>
            </div>

                        <!-- Кнопка сканирования чека -->
            <div style="text-align:center; margin-bottom:12px;">
              <button type="button" id="qrScanBtnAccount" onclick="toggleQrScanAccount()" style="padding:10px 20px; background:#223a22; color:#b7f7b7; border:none; border-radius:10px; font-size:14px; cursor:pointer;">
                📷 Сканировать чек
              </button>
            </div>
            <!-- Контейнер для камеры -->
            <div id="qrReaderAccount" style="display:none; width:100%; max-width:300px; margin:0 auto 12px;"></div>    

            <div class="form-col" style="gap:8px; margin-bottom:12px;">
              <!-- Кастомный селект категории -->
              <div class="custom-select" id="qtCategorySelectAccount">
                <div class="custom-select-trigger" onclick="toggleCustomSelect('qtCategorySelectAccount')">
                  <span id="qtCategoryLabelAccount">Выберите категорию...</span>
                  <span class="custom-select-arrow">▼</span>
                </div>
                <div class="custom-select-options" id="qtCategoryOptionsAccount" style="display:none;"></div>
              </div>
              <input type="hidden" id="qtCategoryAccount" value="">

              <!-- Автокомплит магазина / описания -->
              <div style="position:relative;">
                <input id="qtDescriptionAccount" placeholder="Магазин / описание (необязательно)" autocomplete="off"
                       oninput="filterShopsAccount()" onfocus="filterShopsAccount()"
                       style="width:100%; padding:12px 14px; background:#2a2a2a; border:1px solid var(--border); border-radius:12px; color:var(--text); font-size:15px;">
                <div id="qtShopOptionsAccount" class="custom-select-options" style="display:none; max-height:200px; overflow-y:auto;"></div>
              </div>

              <input id="qtDateAccount" type="date">
            </div>

            <!-- КАЛЬКУЛЯТОР -->
            <div style="display:grid; grid-template-columns:repeat(4,1fr); gap:6px;">
              <button type="button" onclick="calcKeyAccount('7')" class="calc-btn">7</button>
              <button type="button" onclick="calcKeyAccount('8')" class="calc-btn">8</button>
              <button type="button" onclick="calcKeyAccount('9')" class="calc-btn">9</button>
              <button type="button" onclick="calcKeyAccount('÷')" class="calc-op">÷</button>
              <button type="button" onclick="calcKeyAccount('4')" class="calc-btn">4</button>
              <button type="button" onclick="calcKeyAccount('5')" class="calc-btn">5</button>
              <button type="button" onclick="calcKeyAccount('6')" class="calc-btn">6</button>
              <button type="button" onclick="calcKeyAccount('×')" class="calc-op">×</button>
              <button type="button" onclick="calcKeyAccount('1')" class="calc-btn">1</button>
              <button type="button" onclick="calcKeyAccount('2')" class="calc-btn">2</button>
              <button type="button" onclick="calcKeyAccount('3')" class="calc-btn">3</button>
              <button type="button" onclick="calcKeyAccount('-')" class="calc-op">−</button>
              <button type="button" onclick="calcKeyAccount(',')" class="calc-btn">,</button>
              <button type="button" onclick="calcKeyAccount('0')" class="calc-btn">0</button>
              <button type="button" onclick="calcKeyAccount('←')" class="calc-btn">←</button>
              <button type="button" onclick="calcKeyAccount('+')" class="calc-op">+</button>
              <button type="button" onclick="calcKeyAccount('C')" class="calc-btn" style="grid-column:span 3;">C</button>
              <button type="button" onclick="calcKeyAccount('=')" class="calc-op">=</button>
            </div>
          </div>
        </div>
                <!-- ВЫДВИЖНОЕ МЕНЮ ОБЪЕКТА -->
        <div id="accountSidebarOverlay" style="display:none; position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.5); z-index:1001;" onclick="closeAccountModal()"></div>
        <div id="accountSidebar" style="position:fixed; top:0; left:-320px; width:320px; height:100%; background:var(--card); color:var(--text); z-index:1002; transition:left 0.3s; box-shadow:2px 0 10px rgba(0,0,0,0.1); padding:20px; box-sizing:border-box; overflow-y:auto;">
          <div class="row" style="margin-bottom:16px;">
            <div style="font-weight:600;">Объект</div>
            <button onclick="closeAccountModal()" style="background:none; border:none; color:var(--muted); font-size:24px; cursor:pointer;">✕</button>
          </div>

          <!-- ВКЛАДКА РЕДАКТИРОВАНИЯ -->
          <div id="tabContentEdit">
            <form method="POST" action="/accounts/${account.id}/edit" class="form-col">
              <label class="muted" style="font-size:13px;">Название</label>
              <input name="name" value="${account.name.replace(/"/g, '&quot;')}" required>

              <label class="muted" style="font-size:13px;">Тип</label>
              <div class="custom-select" id="accTypeSelect">
                <div class="custom-select-trigger" onclick="toggleCustomSelect('accTypeSelect')">
                  <span id="accTypeLabel">${account.type || 'заказ'}</span>
                  <span class="custom-select-arrow">▼</span>
                </div>
                <div class="custom-select-options" id="accTypeOptions" style="display:none;">
                  ${['заказ', 'недвижимость', 'транспорт', 'оборудование', 'другое'].map(t =>
                    `<div class="custom-select-option" onclick="selectAccType('${t}')">${t}</div>`
                  ).join('')}
                </div>
              </div>
              <input type="hidden" name="type" id="accType" value="${account.type || 'заказ'}">

              <label class="muted" style="font-size:13px;">Сумма договора, ₽</label>
              <input name="contract_amount" type="number" step="0.01" min="0" value="${account.contract_amount || 0}">

              <button type="submit" style="margin-top:8px;">Сохранить</button>
            </form>
          </div>

            <!-- ВКЛАДКА ЗАМЕТОК -->
          <div id="tabContentNotes">
            <div id="notesList" style="max-height:300px; overflow-y:auto; margin-bottom:12px;"></div>
            <div class="form-col">
              <textarea id="newNoteContent" placeholder="Текст новой заметки..." style="width:100%; height:100px; padding:12px; background:#2a2a2a; color:var(--text); border:1px solid var(--border); border-radius:12px; font-family:inherit; font-size:15px; resize:vertical;"></textarea>
              <button type="button" onclick="addNote()" style="width:100%;">Добавить заметку</button>
            </div>
          </div>

          <!-- КНОПКА УДАЛЕНИЯ -->
          <hr style="margin:20px 0; border:none; border-top:1px solid var(--border);">
          <form method="POST" action="/accounts/${account.id}/delete" onsubmit="return confirm('Удалить объект и все его операции? Это действие нельзя отменить.');">
            <button type="submit" style="background:none; border:1px solid var(--danger); color:var(--danger); padding:12px; border-radius:12px; width:100%; cursor:pointer; font-size:15px;">
              Удалить объект
            </button>
          </form>
        </div>
        </div>
        </div>
                <!-- МОДАЛЬНОЕ ОКНО РЕДАКТИРОВАНИЯ -->
        <div id="editModal" style="display:none; position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.5); z-index:1002; align-items:center; justify-content:center;">
          <div style="background:var(--card); border-radius:16px; padding:20px; width:90%; max-width:400px; max-height:90vh; overflow-y:auto; position:relative;">
            <div class="row" style="margin-bottom:16px;">
              <h3 style="margin:0; text-transform:none; color:var(--text); font-size:18px;">Редактировать операцию</h3>
              <div style="display:flex; gap:8px;">
                <button type="button" onclick="deleteTx()" style="background:none; border:none; color:var(--danger); font-size:14px; cursor:pointer; padding:4px 8px;">Удалить</button>
                <button type="button" onclick="saveTx()" style="background:var(--primary); color:white; border:none; border-radius:8px; padding:8px 16px; font-size:14px; cursor:pointer;">Готово</button>
              </div>
            </div>

            <div class="form-col">
              <label class="muted" style="font-size:13px;">Тип</label>
              <select id="editKind" onchange="updateEditCategories()">
                <option value="income">💰 Доход (поступление)</option>
                <option value="expense">💸 Расход (трата)</option>
              </select>

              <label class="muted" style="font-size:13px;">Категория</label>
              <select id="editCategory"></select>

              <label class="muted" style="font-size:13px;">Сумма, ₽</label>
              <input id="editAmount" type="number" step="0.01" min="0" required>

              <label class="muted" style="font-size:13px;">Описание</label>
              <input id="editDescription" placeholder="Описание (необязательно)">

              <label class="muted" style="font-size:13px;">Дата</label>
              <input id="editDate" type="date">
            </div>
          </div>
        </div>

        <script>
        const ACCOUNT_ID = ${account.id};
                    const categories = {
            income: ${JSON.stringify(catsIncome)},
            expense: ${JSON.stringify(catsExpense)}
          };
          function updateCategories(kind) {
            const sel = document.getElementById('categorySelect');
            sel.innerHTML = categories[kind].map(c => '<option value="' + c + '">' + c + '</option>').join('');
          }
                    let currentTxId = null;

                function openEditModal(id, isIncome, category, amount, description, date) {
  currentTxId = id;

  const kindSelect = document.getElementById('editKind');
  if (kindSelect) kindSelect.value = isIncome ? 'income' : 'expense';

  const catSelect = document.getElementById('editCategory');
  if (catSelect) {
    const list = isIncome
      ? ['Задаток', 'Оплата от заказчика', 'Прочее поступление']
      : ['Зарплата работникам', 'Закупка материалов', 'Закупка оборудования', 'Налоги', 'Прочие расходы'];
    catSelect.innerHTML = list.map(c => '<option value="' + c + '">' + c + '</option>').join('');
    catSelect.value = category || '';
  }

  const amountInput = document.getElementById('editAmount');
  if (amountInput) amountInput.value = amount;
  const descInput = document.getElementById('editDescription');
  if (descInput) descInput.value = description || '';
  const dateInput = document.getElementById('editDate');
  if (dateInput) dateInput.value = date || '';

  const modal = document.getElementById('editModal');
  if (modal) modal.style.display = 'flex';
}

        function updateEditCategories() {
  const kind = document.getElementById('editKind')?.value || 'income';
  const list = kind === 'income'
    ? ['Задаток', 'Оплата от заказчика', 'Прочее поступление']
    : ['Зарплата работникам', 'Закупка материалов', 'Закупка оборудования', 'Налоги', 'Прочие расходы'];
  const sel = document.getElementById('editCategory');
  if (sel) {
    sel.innerHTML = list.map(c => '<option value="' + c + '">' + c + '</option>').join('');
  }
}

        async function saveTx() {
          const kind = document.getElementById('editKind').value;
          const category = document.getElementById('editCategory').value;
          const amount = parseFloat(document.getElementById('editAmount').value);
          const description = document.getElementById('editDescription').value;
          const date = document.getElementById('editDate').value;

          if (isNaN(amount) || amount <= 0) {
            alert('Введите корректную сумму');
            return;
          }

          const url = '/accounts/' + ACCOUNT_ID + '/transactions/' + currentTxId + '/edit';
          const response = await fetch(url, {            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ kind, category, amount, description, date })
          });

          if (response.ok) {
            window.location.reload();
          } else {
            alert('Ошибка сохранения');
          }
        }

        async function deleteTx() {
          if (!confirm('Удалить операцию?')) return;
          const url = '/accounts/' + ACCOUNT_ID + '/transactions/' + currentTxId + '/delete';
          const response = await fetch(url, {            method: 'POST'
          });
          if (response.ok) {
            window.location.reload();
          } else {
            alert('Ошибка удаления');
          }
        }
          
                // ===== БЫСТРАЯ ОПЕРАЦИЯ (для страницы объекта) =====
        let qtKindAccount = 'expense';
        let qtExprAccount = '';
        let qtDisplayAccount = '0';

        function openQuickTxAccount() {
          qtKindAccount = 'expense';
          qtExprAccount = '';
          qtDisplayAccount = '0';
          document.getElementById('qtDisplayAccount').textContent = '0';
          const exprEl = document.getElementById('qtExprAccount');
          if (exprEl) exprEl.textContent = '\u00A0';
          document.getElementById('qtDescriptionAccount').value = '';
          document.getElementById('qtDateAccount').value = new Date().toISOString().slice(0,10);
          document.getElementById('qtCategoryLabelAccount').textContent = 'Выберите категорию...';
          document.getElementById('qtCategoryAccount').value = '';
          setQuickKindAccount('expense');
          loadShopsAccount();
          document.getElementById('quickTxModalAccount').style.display = 'flex';
        }

        function closeQuickTxAccount() {
          document.getElementById('quickTxModalAccount').style.display = 'none';
        }

        function setQuickKindAccount(kind) {
          qtKindAccount = kind;
          document.getElementById('qtKindExpenseAccount').style.background = kind === 'expense' ? 'var(--primary)' : '#2a2a2a';
          document.getElementById('qtKindExpenseAccount').style.color = kind === 'expense' ? 'white' : 'var(--text)';
          document.getElementById('qtKindIncomeAccount').style.background = kind === 'income' ? 'var(--primary)' : '#2a2a2a';
          document.getElementById('qtKindIncomeAccount').style.color = kind === 'income' ? 'white' : 'var(--text)';
          loadCategoriesForQuickAccount();
        }

        async function loadCategoriesForQuickAccount() {
          try {
            const res = await fetch('/api/categories?type=' + qtKindAccount);
            const data = await res.json();
            const optionsContainer = document.getElementById('qtCategoryOptionsAccount');
            optionsContainer.innerHTML = data.map(function(c) {
              return '<div class="custom-select-option" onclick="selectCustomOptionAccount(&quot;qtCategorySelectAccount&quot;, &quot;' + c.replace(/"/g, '&quot;') + '&quot;, &quot;' + c.replace(/"/g, '&quot;') + '&quot;)">' + c + '</div>';
            }).join('');
          } catch (e) {
            console.error(e);
          }
        }

        function selectCustomOptionAccount(selectId, value, label) {
          const select = document.getElementById(selectId);
          const trigger = select.querySelector('.custom-select-trigger');
          const labelEl = trigger.querySelector('span');
          labelEl.textContent = label;
          const inputId = selectId.replace('Select', '');
          const hiddenInput = document.getElementById(inputId);
          if (hiddenInput) hiddenInput.value = value;
          select.querySelector('.custom-select-options').style.display = 'none';
        }

        function calcKeyAccount(key) {
          if (key === 'C') { qtExprAccount = ''; updateCalcDisplayAccount('0', ''); return; }
          if (key === '←') { qtExprAccount = qtExprAccount.slice(0, -1); updateCalcDisplayAccount(evalExprSafeAccount(qtExprAccount), qtExprAccount); return; }
          if (key === '=') { const res = evalExprSafeAccount(qtExprAccount); qtExprAccount = res; updateCalcDisplayAccount(res, ''); return; }
          if (key === ',') {
            const parts = qtExprAccount.split(/[\+\-\×\÷]/);
            const last = parts[parts.length - 1];
            if (!last.includes(',')) qtExprAccount += (last === '' ? '0,' : ',');
            updateCalcDisplayAccount(evalExprSafeAccount(qtExprAccount), qtExprAccount);
            return;
          }
          if ('+-×÷'.includes(key)) {
            if (qtExprAccount === '') qtExprAccount = '0';
            const lastChar = qtExprAccount.slice(-1);
            if ('+-×÷'.includes(lastChar)) qtExprAccount = qtExprAccount.slice(0, -1) + key;
            else qtExprAccount += key;
            updateCalcDisplayAccount(evalExprSafeAccount(qtExprAccount), qtExprAccount);
            return;
          }
          const parts = qtExprAccount.split(/[\+\-\×\÷]/);
          let last = parts[parts.length - 1];
          if (last === '0' && key !== ',') qtExprAccount = qtExprAccount.slice(0, -1) + key;
          else if (last === '' && key === '0') qtExprAccount += '0';
          else qtExprAccount += key;
          updateCalcDisplayAccount(evalExprSafeAccount(qtExprAccount), qtExprAccount);
        }

        function evalExprSafeAccount(expr) {
          if (!expr) return '0';
          while (expr.length > 0 && '+-×÷'.includes(expr[expr.length - 1])) expr = expr.slice(0, -1);
          if (expr === '') return '0';
          expr = expr.split(',').join('.').split('×').join('*').split('÷').join('/');
          const tokens = [];
          let num = '';
          for (let i = 0; i < expr.length; i++) {
            const ch = expr[i];
            if ('0123456789.'.includes(ch)) num += ch;
            else if ('+-*/'.includes(ch)) { if (num !== '') { tokens.push(num); num = ''; } tokens.push(ch); }
          }
          if (num !== '') tokens.push(num);
          if (tokens.length === 0) return '0';
          let result = parseFloat(tokens[0]);
          if (isNaN(result)) return '0';
          let i = 1;
          while (i < tokens.length) {
            const op = tokens[i], next = parseFloat(tokens[i + 1]);
            if (isNaN(next)) break;
            if (op === '*') { result *= next; i += 2; }
            else if (op === '/') { if (next === 0) return 'Ошибка'; result /= next; i += 2; }
            else if (op === '+') { result += next; i += 2; }
            else if (op === '-') { result -= next; i += 2; }
            else break;
          }
          if (!isFinite(result)) return 'Ошибка';
          return String(Math.round(result * 100) / 100).replace('.', ',');
        }

        function updateCalcDisplayAccount(result, expr) {
          const exprEl = document.getElementById('qtExprAccount');
          const dispEl = document.getElementById('qtDisplayAccount');
          if (exprEl) exprEl.textContent = expr || '\u00A0';
          if (dispEl) dispEl.textContent = result || '0';
          qtDisplayAccount = result || '0';
        }

        async function saveQuickTxAccount() {
          const amount = parseFloat(qtDisplayAccount.replace(',', '.'));
          if (isNaN(amount) || amount <= 0) { alert('Введите сумму'); return; }
          const category = document.getElementById('qtCategoryAccount').value;
          const description = document.getElementById('qtDescriptionAccount').value.trim();
          const date = document.getElementById('qtDateAccount').value || new Date().toISOString().slice(0,10);
          const res = await fetch('/accounts/' + ACCOUNT_ID + '/transactions', {
            method: 'POST',
            headers: {'Content-Type':'application/x-www-form-urlencoded'},
            body: new URLSearchParams({ kind: qtKindAccount, category, amount, description, date })
          });
          if (!res.ok) { alert('Ошибка сохранения'); return; }
          closeQuickTxAccount();
          window.location.reload();
        }

        // ===== СКАНИРОВАНИЕ QR (страница объекта) =====
        let qrScannerAccount = null;
        let qrScanningAccount = false;

        function toggleQrScanAccount() {
          if (qrScanningAccount) {
            stopQrScanAccount();
          } else {
            startQrScanAccount();
          }
        }

        function startQrScanAccount() {
          const reader = document.getElementById('qrReaderAccount');
          const btn = document.getElementById('qrScanBtnAccount');
          reader.style.display = 'block';
          btn.textContent = '⏹ Остановить сканирование';
          btn.style.background = '#552222';
          btn.style.color = '#f7b7b7';
          qrScanningAccount = true;
          qrScannerAccount = new Html5Qrcode("qrReaderAccount");
          qrScannerAccount.start(
            { facingMode: "environment" },
            { fps: 10, qrbox: 250 },
            (decodedText) => {
              const params = new URLSearchParams(decodedText);
              const sum = parseFloat(params.get('s'));
              const dateStr = params.get('t');
              if (!isNaN(sum)) {
                qtExprAccount = String(sum).replace('.', ',');
                qtDisplayAccount = String(sum).replace('.', ',');
                updateCalcDisplayAccount(qtDisplayAccount, qtDisplayAccount);
              }
              if (dateStr) {
                const d = dateStr.slice(0, 4) + '-' + dateStr.slice(4, 6) + '-' + dateStr.slice(6, 8);
                document.getElementById('qtDateAccount').value = d;
              }
              stopQrScanAccount();
            },
            (error) => { /* игнорируем */ }
          ).catch(err => {
            alert('Ошибка камеры: ' + err);
            reader.style.display = 'none';
            btn.textContent = '📷 Сканировать чек';
            btn.style.background = '#223a22';
            btn.style.color = '#b7f7b7';
            qrScanningAccount = false;
          });
        }

        function stopQrScanAccount() {
          if (qrScannerAccount) {
            qrScannerAccount.stop().then(() => {
              qrScannerAccount.clear();
              document.getElementById('qrReaderAccount').style.display = 'none';
              const btn = document.getElementById('qrScanBtnAccount');
              btn.textContent = '📷 Сканировать чек';
              btn.style.background = '#223a22';
              btn.style.color = '#b7f7b7';
              qrScannerAccount = null;
              qrScanningAccount = false;
            });
          }
        }
          
        let allShopsAccount = [];
        async function loadShopsAccount() {
          try {
            const res = await fetch('/api/shops');
            allShopsAccount = await res.json();
          } catch (e) { console.error(e); }
        }
        function filterShopsAccount() {
          const input = document.getElementById('qtDescriptionAccount');
          const options = document.getElementById('qtShopOptionsAccount');
          const query = input.value.toLowerCase().trim();
          const filtered = query ? allShopsAccount.filter(s => s.name.toLowerCase().includes(query)) : allShopsAccount;
          if (filtered.length === 0) { options.style.display = 'none'; return; }
          options.innerHTML = filtered.map(function(s) {
            return '<div class="custom-select-option" onclick="selectShopAccount(&quot;' + s.name.replace(/"/g, '&quot;') + '&quot;)">' + s.name + '</div>';
          }).join('');
          options.style.display = 'block';
        }
        function selectShopAccount(name) {
          document.getElementById('qtDescriptionAccount').value = name;
          document.getElementById('qtShopOptionsAccount').style.display = 'none';
        }
        document.addEventListener('click', function(e) {
          const input = document.getElementById('qtDescriptionAccount');
          const options = document.getElementById('qtShopOptionsAccount');
          if (input && options && e.target !== input && !options.contains(e.target)) {
            options.style.display = 'none';
          }
        });
                function openAccountModal() {
          document.getElementById('accountSidebar').style.left = '0px';
          document.getElementById('accountSidebarOverlay').style.display = 'block';
        }
        function closeAccountModal() {
          document.getElementById('accountSidebar').style.left = '-320px';
          document.getElementById('accountSidebarOverlay').style.display = 'none';
        }
                  function selectAccType(value) {
          document.getElementById('accType').value = value;
          document.getElementById('accTypeLabel').textContent = value;
          document.getElementById('accTypeOptions').style.display = 'none';
        }
        function switchTab(tab) {
          document.getElementById('tabContentEdit').style.display = tab === 'edit' ? 'block' : 'none';
          document.getElementById('tabContentNotes').style.display = tab === 'notes' ? 'block' : 'none';
          document.getElementById('tabEdit').style.borderBottom = tab === 'edit' ? '2px solid var(--primary)' : 'none';
          document.getElementById('tabNotes').style.borderBottom = tab === 'notes' ? '2px solid var(--primary)' : 'none';
          document.getElementById('tabEdit').style.color = tab === 'edit' ? 'var(--text)' : 'var(--muted)';
          document.getElementById('tabNotes').style.color = tab === 'notes' ? 'var(--text)' : 'var(--muted)';
                    if (tab === 'notes') loadNotes();
        }
        // ===== ЗАМЕТКИ =====
                        async function loadNotes() {
          const response = await fetch('/accounts/' + ACCOUNT_ID + '/notes');
          const notes = await response.json();
          const container = document.getElementById('notesList');
          if (!notes || notes.length === 0) {
            container.innerHTML = '<div class="muted" style="text-align:center; padding:20px;">Заметок пока нет</div>';
            return;
          }
          container.innerHTML = notes.map(function(n) {
            return '<div class="card" id="note-' + n.id + '" style="margin-bottom:10px; padding:12px; position:relative;">' +
              '<div class="note-view" onclick="editNote(' + n.id + ')" style="white-space:pre-wrap; font-size:14px; margin-bottom:8px; cursor:pointer;">' + n.content.replace(/</g, '&lt;') + '</div>' +
              '<div class="note-edit" style="display:none;">' +
                '<textarea id="note-text-' + n.id + '" style="width:100%; height:100px; padding:8px; background:#2a2a2a; color:var(--text); border:1px solid var(--border); border-radius:8px; font-family:inherit; font-size:14px; resize:vertical;">' + n.content.replace(/</g, '&lt;') + '</textarea>' +
                '<div style="display:flex; gap:8px; margin-top:8px;">' +
                  '<button onclick="saveNote(' + n.id + ')" style="padding:8px 16px; font-size:14px;">Сохранить</button>' +
                  '<button onclick="cancelNote(' + n.id + ')" style="padding:8px 16px; font-size:14px; background:#555;">Отмена</button>' +
                '</div>' +
              '</div>' +
              '<div class="muted" style="font-size:11px;">' + new Date(n.created_at).toLocaleString('ru-RU') + '</div>' +
              '<button onclick="deleteNote(' + n.id + ')" style="position:absolute; top:8px; right:8px; background:none; border:none; color:var(--danger); font-size:16px; cursor:pointer;">✕</button>' +
            '</div>';
          }).join('');
        }
        function editNote(id) {
          const card = document.getElementById('note-' + id);
          card.querySelector('.note-view').style.display = 'none';
          card.querySelector('.note-edit').style.display = 'block';
        }

        function cancelNote(id) {
          const card = document.getElementById('note-' + id);
          card.querySelector('.note-view').style.display = 'block';
          card.querySelector('.note-edit').style.display = 'none';
        }

        async function saveNote(id) {
          const content = document.getElementById('note-text-' + id).value.trim();
          if (!content) return;
          const response = await fetch('/accounts/' + ACCOUNT_ID + '/notes/' + id + '/edit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ content })
          });
          if (response.ok) {
            loadNotes();
          } else {
            alert('Ошибка сохранения');
          }
        }
        async function addNote() {
          const content = document.getElementById('newNoteContent').value.trim();
          if (!content) return;
          const response = await fetch('/accounts/' + ACCOUNT_ID + '/notes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ content })
          });
          if (response.ok) {
            document.getElementById('newNoteContent').value = '';
            loadNotes();
          } else {
            alert('Ошибка добавления');
          }
        }

        async function deleteNote(noteId) {
          if (!confirm('Удалить заметку?')) return;
          const response = await fetch('/accounts/' + ACCOUNT_ID + '/notes/' + noteId + '/delete', {
            method: 'POST'
          });
          if (response.ok) {
            loadNotes();
          } else {
            alert('Ошибка удаления');
          }
        }
                  function toggleCustomSelect(id) {
          const select = document.getElementById(id);
          const options = select.querySelector('.custom-select-options');
          const isOpen = options.style.display === 'block';
          document.querySelectorAll('.custom-select-options').forEach(el => el.style.display = 'none');
          if (!isOpen) {
            options.style.display = 'block';
          }
        }
        </script>
      </body></html>
    `);
  } catch (err) {
    console.error(err);
    res.status(500).send('Ошибка загрузки объекта');
  }
});

// ===== РЕДАКТИРОВАНИЕ ОБЪЕКТА (форма) =====
app.get('/accounts/:id/edit', async (req, res) => {
  if (!req.user) return res.redirect('/');

  try {
    const accountResult = await pool.query(
      'SELECT * FROM accounts WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    const account = accountResult.rows[0];
    if (!account) return res.status(404).send('Объект не найден');

    const types = [
      ['заказ', '🏗️ Заказ / подряд'],
      ['недвижимость', '🏠 Недвижимость'],
      ['транспорт', '🚗 Транспорт'],
      ['оборудование', '📦 Оборудование'],
      ['другое', '📁 Другое']
    ];
    const typeOptions = types.map(([v, label]) =>
      `<option value="${v}" ${account.type === v ? 'selected' : ''}>${label}</option>`
    ).join('');

    res.send(`
      <!DOCTYPE html>
      <html><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="manifest" href="/manifest.json">
      <meta name="theme-color" content="#121212">
      <title>Редактировать</title></head>
      <body>
        <style>${COMMON_STYLES}</style>

        <a href="/accounts/${account.id}">← Назад к объекту</a>
        <h2 style="margin-top:16px;">Редактировать объект</h2>

        <form method="POST" action="/accounts/${account.id}/edit" class="form-col" style="margin-top:16px;">
          <label class="muted" style="font-size:13px;">Название</label>
          <input name="name" value="${account.name.replace(/"/g, '&quot;')}" required>

          <label class="muted" style="font-size:13px;">Тип</label>
          <select name="type">${typeOptions}</select>

          <label class="muted" style="font-size:13px;">Сумма договора, ₽</label>
          <input name="contract_amount" type="number" step="0.01" min="0" value="${account.contract_amount || 0}">

          <button type="submit" style="margin-top:8px;">Сохранить</button>
        </form>

        <hr style="margin:30px 0; border:none; border-top:1px solid var(--border);">

        <form method="POST" action="/accounts/${account.id}/delete" onsubmit="return confirm('Удалить объект и все его операции? Это действие нельзя отменить.');">
          <button type="submit" style="background:none; border:1px solid var(--danger); color:var(--danger); padding:12px; border-radius:12px; width:100%; cursor:pointer; font-size:15px;">
            Удалить объект
          </button>
        </form>
      </body></html>
    `);
  } catch (err) {
    console.error(err);
    res.status(500).send('Ошибка загрузки формы');
  }
});

// ===== РЕДАКТИРОВАНИЕ ОБЪЕКТА (сохранение) =====
app.post('/accounts/:id/edit', async (req, res) => {
  if (!req.user) return res.redirect('/');

  try {
    const accountResult = await pool.query(
      'SELECT * FROM accounts WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    const account = accountResult.rows[0];
    if (!account) return res.status(404).send('Объект не найден');

    const { name, type, contract_amount } = req.body;
    if (!name || !name.trim()) return res.redirect('/accounts/' + account.id + '/edit');

    const contract = parseFloat(contract_amount) || 0;

    await pool.query(
      'UPDATE accounts SET name = $1, type = $2, contract_amount = $3 WHERE id = $4 AND user_id = $5',
      [name.trim(), type || null, contract, account.id, req.user.id]
    );

    res.redirect('/accounts/' + account.id);
  } catch (err) {
    console.error(err);
    res.status(500).send('Ошибка сохранения');
  }
});

// ===== ЗАМЕТКИ: ПОЛУЧЕНИЕ СПИСКА =====
app.get('/accounts/:id/notes', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const accountResult = await pool.query(
      'SELECT * FROM accounts WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    if (!accountResult.rows[0]) return res.status(404).json({ error: 'Not found' });

    const notesResult = await pool.query(
      'SELECT * FROM notes WHERE account_id = $1 ORDER BY created_at DESC',
      [req.params.id]
    );
    res.json(notesResult.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ===== ЗАМЕТКИ: ДОБАВЛЕНИЕ =====
app.post('/accounts/:id/notes', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const accountResult = await pool.query(
      'SELECT * FROM accounts WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    if (!accountResult.rows[0]) return res.status(404).json({ error: 'Not found' });

    const content = (req.body.content || '').trim();
    if (!content) return res.status(400).json({ error: 'Empty note' });

    const result = await pool.query(
      'INSERT INTO notes (account_id, content) VALUES ($1, $2) RETURNING *',
      [req.params.id, content]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ===== ЗАМЕТКИ: УДАЛЕНИЕ =====
app.post('/accounts/:accountId/notes/:noteId/delete', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const accountResult = await pool.query(
      'SELECT * FROM accounts WHERE id = $1 AND user_id = $2',
      [req.params.accountId, req.user.id]
    );
    if (!accountResult.rows[0]) return res.status(404).json({ error: 'Not found' });

    await pool.query('DELETE FROM notes WHERE id = $1 AND account_id = $2',
      [req.params.noteId, req.params.accountId]);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ===== ЗАМЕТКИ: РЕДАКТИРОВАНИЕ =====
app.post('/accounts/:accountId/notes/:noteId/edit', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const accountResult = await pool.query(
      'SELECT * FROM accounts WHERE id = $1 AND user_id = $2',
      [req.params.accountId, req.user.id]
    );
    if (!accountResult.rows[0]) return res.status(404).json({ error: 'Not found' });

    const content = (req.body.content || '').trim();
    if (!content) return res.status(400).json({ error: 'Empty note' });

    await pool.query(
      'UPDATE notes SET content = $1 WHERE id = $2 AND account_id = $3',
      [content, req.params.noteId, req.params.accountId]
    );
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});
// ===== УДАЛЕНИЕ ОБЪЕКТА =====
app.post('/accounts/:id/delete', async (req, res) => {
  if (!req.user) return res.redirect('/');

  try {
    const accountResult = await pool.query(
      'SELECT * FROM accounts WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    const account = accountResult.rows[0];
    if (!account) return res.status(404).send('Объект не найден');

    await pool.query('DELETE FROM transactions WHERE account_id = $1', [account.id]);
    await pool.query('DELETE FROM accounts WHERE id = $1', [account.id]);

    res.redirect('/');
  } catch (err) {
    console.error(err);
    res.status(500).send('Ошибка удаления');
  }
});

// ===== ДОБАВЛЕНИЕ ОПЕРАЦИИ =====
app.post('/accounts/:id/transactions', async (req, res) => {
  if (!req.user) return res.redirect('/');

  try {
    const accountResult = await pool.query(
      'SELECT * FROM accounts WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    const account = accountResult.rows[0];
    if (!account) return res.status(404).send('Объект не найден');

    const kind = req.body.kind === 'expense' ? 'expense' : 'income';
    const rawAmount = parseFloat(req.body.amount);
    if (isNaN(rawAmount) || rawAmount <= 0) return res.redirect('/accounts/' + account.id);

    const amount = kind === 'expense' ? -rawAmount : rawAmount;
    const category = (req.body.category || '').trim() || null;
    const description = (req.body.description || '').trim() || null;
    const date = req.body.date || new Date().toISOString().slice(0, 10);

    await pool.query(
      'INSERT INTO transactions (account_id, amount, category, description, date) VALUES ($1, $2, $3, $4, $5)',
      [account.id, amount, category, description, date]
    );

    res.redirect('/accounts/' + account.id);
  } catch (err) {
    console.error(err);
    res.status(500).send('Ошибка добавления');
  }
});

// ===== УДАЛЕНИЕ ОПЕРАЦИИ =====
app.post('/accounts/:accountId/transactions/:txId/delete', async (req, res) => {
  if (!req.user) return res.redirect('/');

  try {
    const accountResult = await pool.query(
      'SELECT * FROM accounts WHERE id = $1 AND user_id = $2',
      [req.params.accountId, req.user.id]
    );
    const account = accountResult.rows[0];
    if (!account) return res.status(404).send('Объект не найден');

    await pool.query('DELETE FROM transactions WHERE id = $1 AND account_id = $2',
      [req.params.txId, account.id]);

    res.redirect('/accounts/' + account.id);
  } catch (err) {
    console.error(err);
    res.status(500).send('Ошибка удаления операции');
  }
});

// ===== РЕДАКТИРОВАНИЕ ОПЕРАЦИИ (сохранение) =====
app.post('/accounts/:accountId/transactions/:txId/edit', async (req, res) => {
  if (!req.user) return res.redirect('/');

  try {
    const accountResult = await pool.query(
      'SELECT * FROM accounts WHERE id = $1 AND user_id = $2',
      [req.params.accountId, req.user.id]
    );
    const account = accountResult.rows[0];
    if (!account) return res.status(404).send('Объект не найден');

    const txResult = await pool.query(
      'SELECT * FROM transactions WHERE id = $1 AND account_id = $2',
      [req.params.txId, account.id]
    );
    const tx = txResult.rows[0];
    if (!tx) return res.status(404).send('Операция не найдена');

    const kind = req.body.kind === 'expense' ? 'expense' : 'income';
    const rawAmount = parseFloat(req.body.amount);
    if (isNaN(rawAmount) || rawAmount <= 0) {
      return res.redirect('/accounts/' + account.id + '/transactions/' + tx.id + '/edit');
    }

    const amount = kind === 'expense' ? -rawAmount : rawAmount;
    const category = (req.body.category || '').trim() || null;
    const description = (req.body.description || '').trim() || null;
    const date = req.body.date || new Date().toISOString().slice(0, 10);

    await pool.query(
      'UPDATE transactions SET amount = $1, category = $2, description = $3, date = $4 WHERE id = $5 AND account_id = $6',
      [amount, category, description, date, tx.id, account.id]
    );

    res.redirect('/accounts/' + account.id);
  } catch (err) {
    console.error(err);
    res.status(500).send('Ошибка сохранения операции');
  }
});
// ===== СОЗДАНИЕ ОБЪЕКТА =====
app.post('/accounts', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const { name, type, contract_amount } = req.body;
    if (!name || !name.trim()) {
      // Если это обычная форма — редирект; если fetch — JSON
      if (req.headers.accept && req.headers.accept.includes('application/json')) {
        return res.status(400).json({ error: 'Name required' });
      }
      return res.redirect('/');
    }
    const contract = parseFloat(contract_amount) || 0;

    const result = await pool.query(
      'INSERT INTO accounts (user_id, name, type, currency, contract_amount) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [req.user.id, name.trim(), type || null, 'RUB', contract]
    );

    // Если это fetch (Accept: application/json) — возвращаем JSON
    if (req.headers.accept && req.headers.accept.includes('application/json')) {
      return res.json(result.rows[0]);
    }
    // Если обычная форма — редирект на главную
    res.redirect('/');
  } catch (err) {
    console.error(err);
    if (req.headers.accept && req.headers.accept.includes('application/json')) {
      return res.status(500).json({ error: 'Ошибка создания объекта' });
    }
    res.status(500).send('Ошибка создания объекта');
  }
});
// ===== API: СПИСОК ОБЪЕКТОВ (JSON) =====
app.get('/api/accounts', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const result = await pool.query(
      'SELECT * FROM accounts WHERE user_id = $1 ORDER BY id DESC',
      [req.user.id]
    );
    const accounts = result.rows;
    const out = [];
    for (const a of accounts) {
      const s = await getAccountStats(a);
      const earned = s.debt <= 0 ? s.profit : s.projectedProfit;
      out.push({
        id: a.id,
        name: a.name,
        type: a.type || 'другое',
        contract: s.contract,
        paid: s.paid,
        expense: s.expense,
        debt: s.debt,
        earned: earned,
        debtClosed: s.debt <= 0,
        icon: typeIcon(a.type)
      });
    }
    res.json(out);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ===== API: КАТЕГОРИИ (JSON) =====
app.get('/api/categories', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  const type = req.query.type === 'income' ? 'income' : 'expense';
  try {
    const result = await pool.query(
      'SELECT name FROM categories WHERE user_id = $1 AND type = $2 ORDER BY name',
      [req.user.id, type]
    );
    res.json(result.rows.map(r => r.name));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ===== API: СПИСОК МАГАЗИНОВ =====
app.get('/api/shops', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const result = await pool.query(
      'SELECT id, name FROM shops WHERE user_id = $1 ORDER BY name',
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ===== УПРАВЛЕНИЕ МАГАЗИНАМИ =====
app.get('/shops', async (req, res) => {
  if (!req.user) return res.redirect('/');
  try {
    const shopsResult = await pool.query(
      'SELECT * FROM shops WHERE user_id = $1 ORDER BY name',
      [req.user.id]
    );
    const shops = shopsResult.rows;

    const renderList = shops.length
      ? shops.map(s => `
          <div class="row" style="padding:10px 0; border-bottom:1px solid var(--border);">
            <span>${s.name}</span>
            <form method="POST" action="/shops/${s.id}/delete" style="margin:0;" onsubmit="return confirm('Удалить магазин?');">
              <button type="submit" style="background:none; border:none; color:var(--danger); font-size:16px; cursor:pointer;">✕</button>
            </form>
          </div>
        `).join('')
      : '<div class="muted" style="padding:10px 0;">Магазинов пока нет</div>';

    res.send(`
      <!DOCTYPE html>
      <html><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Магазины</title></head>
      <body>
        <style>${COMMON_STYLES}</style>

        <a href="/">← На главную</a>
        <h2 style="margin-top:16px;">Управление магазинами</h2>

        <div class="card" style="margin-bottom:16px;">${renderList}</div>

        <h3>Добавить магазин</h3>
        <form method="POST" action="/shops" class="form-col">
          <input name="name" placeholder="Название магазина" required>
          <button type="submit">Добавить</button>
        </form>
      </body></html>
    `);
  } catch (err) {
    console.error(err);
    res.status(500).send('Ошибка загрузки магазинов');
  }
});

// ===== ДОБАВЛЕНИЕ МАГАЗИНА =====
app.post('/shops', async (req, res) => {
  if (!req.user) return res.redirect('/');
  try {
    const { name } = req.body;
    if (!name || !name.trim()) return res.redirect('/shops');
    await pool.query(
      'INSERT INTO shops (user_id, name) VALUES ($1, $2)',
      [req.user.id, name.trim()]
    );
    res.redirect('/shops');
  } catch (err) {
    console.error(err);
    res.status(500).send('Ошибка добавления магазина');
  }
});

// ===== УДАЛЕНИЕ МАГАЗИНА =====
app.post('/shops/:id/delete', async (req, res) => {
  if (!req.user) return res.redirect('/');
  try {
    await pool.query(
      'DELETE FROM shops WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    res.redirect('/shops');
  } catch (err) {
    console.error(err);
    res.status(500).send('Ошибка удаления магазина');
  }
});

// ===== АВТОРИЗАЦИЯ =====
app.get('/auth/yandex', passport.authenticate('yandex'));
app.get('/auth/callback',
  passport.authenticate('yandex', { failureRedirect: '/' }),
  (req, res) => res.redirect('/')
);

app.get('/logout', (req, res) => {
  req.logout(() => res.redirect('/'));
});

const PORT = process.env.PORT || 8080;
app.get('/health', (req, res) => {
  res.status(200).send('OK');
});
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Сервер запущен на порту ${PORT}!`);
});
// ===== УПРАВЛЕНИЕ КАТЕГОРИЯМИ =====
app.get('/settings', async (req, res) => {
  if (!req.user) return res.redirect('/');

  try {
    const incomeResult = await pool.query(
      'SELECT * FROM categories WHERE user_id = $1 AND type = $2 ORDER BY name',
      [req.user.id, 'income']
    );
    const expenseResult = await pool.query(
      'SELECT * FROM categories WHERE user_id = $1 AND type = $2 ORDER BY name',
      [req.user.id, 'expense']
    );
    const incomeCats = incomeResult.rows;
    const expenseCats = expenseResult.rows;

    const renderList = (cats, type) => cats.length
      ? cats.map(c => `
          <div class="row" style="padding:10px 0; border-bottom:1px solid var(--border);">
            <span>${c.name}</span>
            <form method="POST" action="/categories/${c.id}/delete" style="margin:0;" onsubmit="return confirm('Удалить категорию?');">
              <button type="submit" style="background:none; border:none; color:var(--danger); font-size:16px; cursor:pointer;">✕</button>
            </form>
          </div>
        `).join('')
      : '<div class="muted" style="padding:10px 0;">Нет категорий</div>';

    res.send(`
      <!DOCTYPE html>
      <html><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Категории</title></head>
      <body>
        <style>${COMMON_STYLES}</style>

        <a href="/">← На главную</a>
        <h2 style="margin-top:16px;">Управление категориями</h2>

        <h3>Доходы</h3>
        <div class="card" style="margin-bottom:16px;">${renderList(incomeCats, 'income')}</div>

        <h3>Расходы</h3>
        <div class="card" style="margin-bottom:16px;">${renderList(expenseCats, 'expense')}</div>

        <h3>Добавить категорию</h3>
        <form method="POST" action="/categories" class="form-col">
          <select name="type">
            <option value="income">Доход</option>
            <option value="expense">Расход</option>
          </select>
          <input name="name" placeholder="Название категории" required>
          <button type="submit">Добавить</button>
        </form>
      </body></html>
    `);
  } catch (err) {
    console.error(err);
    res.status(500).send('Ошибка загрузки категорий');
  }
});

// ===== ДОБАВЛЕНИЕ КАТЕГОРИИ =====
app.post('/categories', async (req, res) => {
  if (!req.user) return res.redirect('/');

  try {
    const { name, type } = req.body;
    if (!name || !name.trim()) return res.redirect('/settings');
    if (type !== 'income' && type !== 'expense') return res.redirect('/settings');

    await pool.query(
      'INSERT INTO categories (user_id, name, type) VALUES ($1, $2, $3)',
      [req.user.id, name.trim(), type]
    );

    res.redirect('/settings');
  } catch (err) {
    console.error(err);
    res.status(500).send('Ошибка добавления категории');
  }
});

// ===== УДАЛЕНИЕ КАТЕГОРИИ =====
app.post('/categories/:id/delete', async (req, res) => {
  if (!req.user) return res.redirect('/');

  try {
    await pool.query(
      'DELETE FROM categories WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    res.redirect('/settings');
  } catch (err) {
    console.error(err);
    res.status(500).send('Ошибка удаления категории');
  }
});
