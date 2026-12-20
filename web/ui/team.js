// Владелец: команда (анкеты, аватарки, приглашения, статистика) и допуск гостей.
// Разметку и события держим здесь, app.js только подставляет панели в «Управление».
import { svg } from '/icons.js';

const ROLE = { owner: 'Владелец', barista: 'Бариста', accountant: 'Бухгалтер' };
const POSITIONS = ['Бариста', 'Старший бариста', 'Кассир', 'Управляющий', 'Бухгалтер'];
const CUSTOM_POSITION = '__custom__';
const STATUS = {
  active: ['ok', 'в команде'], new: ['info', 'ещё не заходил'], invited: ['warn', 'ждёт приглашения'], disabled: ['bad', 'отключён'],
};
const ORDER = { pending: ['info', 'ждёт оплату'], paid: ['ok', 'оплачен'], expired: ['', 'истёк'], cancelled: ['', 'отменён'] };
const MODES = [
  ['open', 'Все', 'Любой, кто открыл бота или QR, может заказать. Не больше двух неоплаченных счетов на человека.'],
  ['table', 'Только со столика', 'Заказать можно лишь по QR в кофейне. При включении прежние ссылки, QR и экран стойки нужно открыть заново.'],
  ['closed', 'Выключен', 'Счета выставляют только сотрудники.'],
];
const PERIODS = [[1, 'Сегодня'], [7, '7 дней'], [30, '30 дней']];

export function createTeam(ui) {
  const { api, esc, money, toast, copy, view, openSheet, closeSheet, dateTime, plural, share, haptic, refresh } = ui;
  let period = 7;
  let member = null;
  let shown = null; // какая карточка открыта: повторная отрисовка не должна прыгать наверх

  const initial = (name) => esc((String(name || '?').trim().slice(0, 1) || '?').toUpperCase());
  const face = (m, cls = '') => (m.avatar
    ? `<img class="face ${cls}" src="${esc(m.avatar)}" alt="" />`
    : `<span class="face ${cls}" aria-hidden="true">${initial(m.name)}</span>`);
  const pill = (status) => `<span class="pill ${STATUS[status][0]}">${STATUS[status][1]}</span>`;
  const title = (m) => m.name || (m.tg_id ? `ID ${m.tg_id}` : 'Без имени');
  const sub = (m) => [ROLE[m.role], m.position].filter(Boolean).map(esc).join(' · ');
  function positionField(value = '', context = 'profile') {
    const custom = Boolean(value && !POSITIONS.includes(value));
    const options = POSITIONS.map((title) => `<option value="${title}"${title === value ? ' selected' : ''}>${title}</option>`).join('');
    return `<div class="team-position">
      <label><span id="team-position-${context}">Должность</span><select name="position" aria-labelledby="team-position-${context}">
        <option value=""${!value ? ' selected' : ''}>Не указана</option>${options}
        <option value="${CUSTOM_POSITION}"${custom ? ' selected' : ''}>Своя должность</option>
      </select></label>
      <label data-tm-position-custom${custom ? '' : ' hidden'}>Название должности
        <input name="position_custom" maxlength="60" value="${custom ? esc(value) : ''}" placeholder="Например, обжарщик" ${custom ? 'required' : 'disabled'} />
      </label>
    </div>`;
  }

  // ---------- панели на «Управлении» ----------
  function teamPanel(list) {
    shown = null;
    return `<section class="panel"><h3 class="panel-t">${svg('users', 18)} Команда <span class="muted panel-note">выручка за сегодня</span></h3>
      <ul class="team">${list.map((m) => `<li><a class="mate${m.status === 'disabled' ? ' off' : ''}" href="#/manage/${m.id}">
        ${face(m)}<span class="mate-main"><b>${esc(title(m))}</b><small>${sub(m)}</small>${m.status === 'active' ? '' : pill(m.status)}</span>
        <span class="mate-side"><b class="num">${money(m.stats.fiat)}</b><small>${m.stats.paid} ${plural(m.stats.paid, 'оплата', 'оплаты', 'оплат')}</small></span>
        ${svg('chevronRight', 18)}</a></li>`).join('')}</ul>
      <button class="btn primary block" data-tm-add>${svg('plus', 18)} Добавить сотрудника</button></section>`;
  }

  function guestsPanel({ mode, guests }) {
    const hint = MODES.find(([k]) => k === mode)?.[2] || '';
    return `<section class="panel"><h3 class="panel-t">${svg('shield', 18)} Кто может заказывать сам</h3>
      <div class="chips modes" role="group" aria-label="Режим самозаказа">${MODES.map(([k, l]) =>
        `<button class="chip${mode === k ? ' on' : ''}" data-tm-mode="${k}" aria-pressed="${mode === k}">${l}</button>`).join('')}</div>
      <p class="fine">${hint}</p>
      ${guests.length ? `<ul class="team">${guests.map((g) => `<li class="mate${g.blocked ? ' off' : ''}">
        ${face(g)}<span class="mate-main"><b>${esc(g.name || 'ID ' + g.tg_id)}</b>
          <small class="num">${g.username ? '@' + esc(g.username) + ' · ' : ''}${g.orders} ${plural(g.orders, 'заказ', 'заказа', 'заказов')} · ${money(g.fiat)}</small></span>
        <button class="btn sm${g.blocked ? '' : ' danger'}" data-tm-block="${g.tg_id}" data-on="${g.blocked ? 0 : 1}">${g.blocked ? 'Вернуть' : 'Блок'}</button></li>`).join('')}</ul>`
        : '<p class="fine">Гости из Telegram появятся здесь после первого входа.</p>'}</section>`;
  }

  // ---------- карточка сотрудника ----------
  function memberHtml(m) {
    const s = m.stats;
    const max = Math.max(1, ...s.byDay.map((d) => d.fiat));
    const meta = [
      m.tg_id ? `ID ${m.tg_id}` : 'Telegram ещё не привязан',
      m.username ? '@' + m.username : '',
      m.last_seen_at ? 'был ' + dateTime(m.last_seen_at) : '',
      m.invite_expires_at ? 'ссылка действует до ' + dateTime(m.invite_expires_at) : '',
    ].filter(Boolean).map(esc).join(' · ');
    const actions = [
      m.invitable ? `<button class="btn primary" data-tm-invite>${svg('link', 18)} Приглашение</button>` : '',
      !m.fixed ? `<button class="btn${m.status === 'disabled' ? '' : ' danger'}" data-tm-active="${m.status === 'disabled' ? 1 : 0}">
        ${svg(m.status === 'disabled' ? 'check' : 'lock', 18)} ${m.status === 'disabled' ? 'Включить' : 'Отключить'}</button>` : '',
    ].join('');
    return `<header class="page-head member-head"><a class="icon-btn" href="#/manage" aria-label="Назад к управлению">${svg('back', 20)}</a><h1 class="display">Сотрудник</h1></header>
      <section class="panel profile">
        ${m.editable ? `<label class="face-pick">${face(m, 'big')}<span>${m.avatar ? 'Заменить фото' : 'Добавить фото'}</span>
          <input type="file" accept="image/*" data-tm-avatar /></label>` : face(m, 'big')}
        <h2>${esc(title(m))}</h2>
        <p class="muted">${sub(m)}</p>
        ${pill(m.status)}
        <p class="fine num">${meta}</p>
        ${actions ? `<div class="row-actions">${actions}</div>` : ''}
        ${m.avatar && m.editable ? '<button class="ghost sm" data-tm-nophoto>Убрать фото</button>' : ''}
      </section>
      <div class="chips period">${PERIODS.map(([d, l]) => `<button class="chip${period === d ? ' on' : ''}" data-tm-period="${d}">${l}</button>`).join('')}</div>
      <div class="kpis">
        <div class="kpi hero"><small>Выручка</small><b class="num">${money(s.fiat)}</b><span class="num">${esc(String(s.zec).replace('.', ','))} в Zcash</span></div>
        <div class="kpi"><small>Оплачено</small><b class="num">${s.paid}</b><span>из ${s.orders} выставленных</span></div>
        <div class="kpi"><small>Средний чек</small><b class="num">${money(s.average)}</b><span>чаевые ${money(s.tips)}</span></div>
        <div class="kpi"><small>Не оплачено</small><b class="num">${s.cancelled + s.expired + s.pending}</b><span>отменено ${s.cancelled} · истекло ${s.expired}</span></div>
      </div>
      ${s.byDay.length ? `<section class="panel"><h3 class="panel-t">${svg('chart', 18)} По дням</h3>
        <div class="bars">${s.byDay.map((d, i) => `<div class="bar" style="--h:${(d.fiat / max).toFixed(3)};--i:${i}" title="${esc(d.day)}: ${money(d.fiat)}"><i></i><small>${esc(d.day.slice(8))}.${esc(d.day.slice(5, 7))}</small></div>`).join('')}</div></section>` : ''}
      ${s.top.length ? `<section class="panel"><h3 class="panel-t">${svg('cup', 18)} Что продаёт</h3>${s.top.map((i) =>
        `<div class="kv"><span>${esc(i.name)}</span><b class="num">${i.qty} шт · ${money(i.fiat)}</b></div>`).join('')}</section>` : ''}
      <section class="panel"><h3 class="panel-t">${svg('receipt', 18)} Последние заказы</h3>${s.recent.length ? s.recent.map((o) =>
        `<a class="kv" href="#/bill/${o.id}"><span class="num">${esc(o.code)} · ${dateTime(o.created_at)}</span>
          <b><span class="num">${money(o.total_fiat)}</span> <span class="pill ${ORDER[o.status][0]}">${ORDER[o.status][1]}</span></b></a>`).join('')
        : '<p class="fine">За этот период заказов не было.</p>'}</section>
      ${m.editable ? `<section class="panel"><h3 class="panel-t">${svg('settings', 18)} Анкета</h3>
        <form class="form" data-tm-profile>
          <label>Имя<input name="name" maxlength="80" value="${esc(m.name)}" /></label>
          ${positionField(m.position)}
          <label>Телефон<input name="phone" maxlength="32" inputmode="tel" value="${esc(m.phone)}" /></label>
          <label>Роль<select name="role" ${m.fixed ? 'disabled' : ''}>${Object.entries(ROLE).filter(([k]) => k !== 'owner' || m.tg_id)
            .map(([k, l]) => `<option value="${k}" ${m.role === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label>Заметка<textarea name="note" rows="3" maxlength="500">${esc(m.note)}</textarea></label>
          <button class="btn primary block">Сохранить</button>
        </form></section>` : ''}
      ${m.fixed ? '' : `<button class="btn danger block" data-tm-remove>${svg('trash', 18)} Удалить из команды</button>`}`;
  }

  async function renderMember(id) {
    member = await api(`/team/${id}?days=${period}`);
    view(memberHtml(member), 'manage');
    if (shown !== id) window.scrollTo(0, 0);
    shown = id;
  }

  // ---------- добавление и приглашение ----------
  function addSheet() {
    openSheet(`<div class="sheet-body"><h2>Новый сотрудник</h2>
      <form class="form" data-tm-new>
        <label>Имя<input name="name" maxlength="80" required autocomplete="off" /></label>
        <label>Роль<select name="role"><option value="barista">Бариста</option><option value="accountant">Бухгалтер</option><option value="owner">Владелец</option></select></label>
        <label>Telegram ID<input name="tg_id" inputmode="numeric" pattern="[1-9][0-9]{0,15}" autocomplete="off" placeholder="необязательно" /></label>
        ${positionField('', 'invite')}
        <label>Телефон<input name="phone" maxlength="32" inputmode="tel" /></label>
        <p class="fine">С ID доступ получит только этот аккаунт (сотрудник узнаёт свой ID командой /help в боте). Без ID доступ получит тот, кто первым откроет ссылку-приглашение.</p>
        <button class="btn primary block">Добавить и пригласить</button>
      </form></div>`, 'cart');
  }

  async function invite(id, name) {
    const inv = await api(`/team/${id}/invite`, { method: 'POST' });
    const text = inv.link || `/start ${inv.code}`;
    openSheet(`<div class="sheet-body"><h2>Приглашение${name ? ': ' + esc(name) : ''}</h2>
      <p class="muted">${inv.link ? 'Отправьте ссылку сотруднику. Он нажмёт «Запустить» и получит доступ.'
        : 'Бот сейчас не запущен. Сотрудник может отправить ему эту команду позже.'}</p>
      <code class="invite">${esc(text)}</code>
      ${inv.link ? `<button class="btn primary block" data-tm-share="${esc(inv.link)}">${svg('arrow', 18)} Отправить в Telegram</button>` : ''}
      <button class="btn block" data-tm-copy="${esc(text)}">${svg('copy', 18)} Скопировать</button>
      <p class="fine">Действует 48 часов и срабатывает один раз. Новая ссылка отменяет прежнюю. Когда сотрудник войдёт, вам придёт сообщение от бота.</p>
    </div>`, 'cart');
  }

  // Квадрат 256×256: на сервер уходит около 20 КБ вместо фото с камеры.
  async function shrink(file) {
    const image = await createImageBitmap(file);
    const side = Math.min(image.width, image.height);
    const canvas = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
    canvas.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 256, 256);
    image.close();
    return canvas.toDataURL('image/jpeg', .82);
  }

  const fail = (e) => { toast(e.message, 'bad'); haptic('err'); };
  const patch = (body) => api(`/team/${member.id}`, { method: 'PATCH', body });

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-tm-add],[data-tm-mode],[data-tm-block],[data-tm-period],[data-tm-invite],[data-tm-active],[data-tm-remove],[data-tm-nophoto],[data-tm-share],[data-tm-copy]');
    if (!b) return;
    const d = b.dataset;
    try {
      if ('tmAdd' in d) return addSheet();
      if ('tmShare' in d) return share(d.tmShare, 'Приглашение в команду кофейни. Действует 48 часов.');
      if ('tmCopy' in d) return copy(d.tmCopy, 'Приглашение скопировано');
      if ('tmPeriod' in d) { period = Number(d.tmPeriod); return await renderMember(member.id); }
      if ('tmInvite' in d) { await invite(member.id, member.name); return; }
      if ('tmMode' in d) {
        if (d.tmMode === 'table' && !confirm('Прежние ссылки, QR и открытый экран стойки перестанут работать: их нужно открыть заново. Продолжить?')) return;
        await api('/guests/mode', { method: 'PUT', body: { mode: d.tmMode } });
        toast('Режим гостей изменён');
        return await refresh();
      }
      if ('tmBlock' in d) {
        await api(`/guests/${d.tmBlock}/block`, { method: 'POST', body: { blocked: d.on === '1' } });
        return await refresh();
      }
      if ('tmActive' in d) {
        if (d.tmActive === '0' && !confirm('Отключить доступ? Заказы и статистика сохранятся.')) return;
        await patch({ active: d.tmActive === '1' });
        return await renderMember(member.id);
      }
      if ('tmRemove' in d) {
        if (!confirm('Удалить из команды? Анкета и фото пропадут, заказы останутся в отчётах.')) return;
        await api(`/team/${member.id}`, { method: 'DELETE' });
        toast('Удалён из команды');
        location.hash = '#/manage';
        return;
      }
      if ('tmNophoto' in d) {
        await api(`/team/${member.id}/avatar`, { method: 'PUT', body: { image: null } });
        return await renderMember(member.id);
      }
    } catch (err) { fail(err); }
  });

  document.addEventListener('change', async (e) => {
    const position = e.target.closest('select[name="position"]');
    if (position?.form?.matches('[data-tm-new], [data-tm-profile]')) {
      const own = position.value === CUSTOM_POSITION;
      const input = position.form.elements.position_custom;
      input.closest('[data-tm-position-custom]').hidden = !own;
      input.disabled = !own;
      input.required = own;
      input.setCustomValidity('');
      return;
    }
    const input = e.target.closest('[data-tm-avatar]');
    const file = input?.files?.[0];
    if (!file) return;
    try {
      const image = await shrink(file).catch(() => { throw new Error('Не удалось прочитать картинку'); });
      await api(`/team/${member.id}/avatar`, { method: 'PUT', body: { image } });
      haptic('ok');
      await renderMember(member.id);
    } catch (err) { fail(err); }
  });

  document.addEventListener('input', (e) => {
    if (e.target.matches('input[name="position_custom"]')) e.target.setCustomValidity('');
  });

  document.addEventListener('submit', async (e) => {
    const form = e.target;
    if (!form.matches('[data-tm-new], [data-tm-profile]')) return;
    e.preventDefault();
    const fields = Object.fromEntries(new FormData(form));
    if (fields.position === CUSTOM_POSITION) {
      fields.position = form.elements.position_custom.value.trim();
      if (!fields.position) {
        form.elements.position_custom.setCustomValidity('Введите название должности');
        form.elements.position_custom.reportValidity();
        return;
      }
    }
    delete fields.position_custom;
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      if (form.matches('[data-tm-profile]')) {
        await patch(fields);
        toast('Анкета сохранена');
        return await renderMember(member.id);
      }
      if (fields.tg_id) fields.tg_id = Number(fields.tg_id); else delete fields.tg_id;
      const added = await api('/team', { method: 'POST', body: fields });
      haptic('ok');
      closeSheet(true);
      await refresh();
      await invite(added.id, added.name);
    } catch (err) { button.disabled = false; fail(err); }
  });

  return { teamPanel, guestsPanel, renderMember };
}
