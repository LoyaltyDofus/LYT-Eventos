import { el, api, windowBox, teamTag, ROLE, chip, icon } from '../core.js';

export async function teamsView() {
  const teams = await api('GET', '/teams');
  return [el('div', { class: 'pagehead' }, el('h1', {}, 'Equipos'), el('p', {}, 'Los equipos que compiten dentro de la alianza.')), teams.length ? el('div', { class: 'grid g3' }, teams.map((t) => el('a', { class: 'tile', href: `#/equipos/${t.id}`, style: { borderTop: `4px solid ${t.color}` } },
    el('h3', {}, teamTag(t.name, t.color)), t.motto ? el('p', { class: 'small muted' }, `“${t.motto}”`) : null,
    el('div', { class: 'small' }, '👥 ', t.members, ' integrantes', t.captain ? [' · Capitán: ', el('b', {}, t.captain)] : '')))) : el('div', { class: 'empty' }, icon('users'), 'Aún no hay equipos.')];
}

export async function teamDetailView(id) {
  const t = await api('GET', `/teams/${id}`);
  return windowBox(t.name, el('div', { class: 'stack' },
    t.motto ? el('p', { class: 'muted' }, `“${t.motto}”`) : null,
    el('table', { class: 't' }, el('thead', {}, el('tr', {}, el('th', {}, 'Integrante'), el('th', {}, 'Gremio'), el('th', {}, 'Rango'), el('th', {}, 'Personajes'))),
      el('tbody', {}, t.members.map((m) => el('tr', {}, el('td', {}, m.display_name, m.id === t.captain_id ? ' 👑' : '', m.role !== 'member' ? [' ', chip(ROLE[m.role], 'gold')] : ''),
        el('td', {}, m.guild || '—'), el('td', {}, m.guild_rank), el('td', { class: 'small' }, m.characters || '—'))))),
    el('a', { href: '#/equipos' }, '← Todos los equipos')), { actions: el('span', { class: 'dot', style: { background: t.color, width: '18px', height: '18px' } }) });
}
