const PAGE_SIZE = 24;
const usernamePattern = /^[a-z0-9_]{3,24}$/;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

function button(text, className, action) {
  const node = element('button', className, text);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function initials(name) {
  return String(name || '').trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0] || '').join('').toLocaleUpperCase('pt-BR') || 'EC';
}

function joinedDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : `No Club desde ${date.toLocaleDateString('pt-BR', {month: 'long', year: 'numeric'})}`;
}

function personName(person) {
  return String(person.displayName || person.username || 'Pessoa do Club');
}

export function createPeopleView({requestJSON, onOpenAccount, copyId, safeImage, emoteName = () => undefined}) {
  const root = document.querySelector('#people-section');
  let identity = null;
  let identityName = '';
  let ready = false;
  let active = false;
  let version = 0;
  let mode = 'directory';
  let selectedUsername = '';
  let query = '';
  let searchDraft = '';
  let people = [];
  let nextCursor = null;
  let directoryLoaded = false;
  let unattributedUploadCount = 0;
  let person = null;
  let tab = 'uploaded';
  let items = [];
  let total = 0;
  let nextOffset = null;
  let profileLoaded = false;
  let loading = false;
  let error = '';
  let retryAction = null;

  function focusHeading() {
    const heading = root.querySelector('#people-title');
    heading?.focus({preventScroll: true});
  }

  function heading(title, eyebrow = 'QUEM FAZ O CLUB') {
    const header = element('header', 'people-heading');
    const copy = element('div');
    copy.append(element('span', 'people-eyebrow', eyebrow));
    const titleNode = element('h2', '', title);
    titleNode.id = 'people-title';
    titleNode.tabIndex = -1;
    copy.append(titleNode);
    header.append(copy);
    return header;
  }

  function status(message, isError = false) {
    const node = element('div', `people-status${isError ? ' people-status-error' : ''}`);
    node.setAttribute('role', isError ? 'alert' : 'status');
    node.append(element('p', '', message));
    if (isError && retryAction) node.append(button('Tentar novamente', 'button secondary', retryAction));
    return node;
  }

  function stat(value, label) {
    const node = element('span', 'people-stat');
    node.append(element('strong', '', count(value).toLocaleString('pt-BR')), element('span', '', label));
    return node;
  }

  function personRow(member) {
    const row = element('li', 'people-row');
    const openButton = button('', 'people-person', () => open(member.username));
    const avatar = element('span', 'people-avatar', initials(personName(member)));
    avatar.setAttribute('aria-hidden', 'true');
    const name = element('span', 'people-person-name');
    name.append(element('strong', '', personName(member)), element('span', '', `@${member.username}`));
    openButton.append(avatar, name);
    openButton.setAttribute('aria-label', `Ver perfil de ${personName(member)}, @${member.username}`);
    const stats = element('div', 'people-row-stats');
    stats.append(stat(member.uploadedCount, 'enviados'), stat(member.savedCount, 'salvos'));
    const action = button('Ver perfil', 'people-open', () => open(member.username));
    action.append(icon('arrow'));
    action.setAttribute('aria-label', `Ver perfil de @${member.username}`);
    row.append(openButton, stats, action);
    return row;
  }

  function directory() {
    root.append(mobileMenu());
    root.append(heading('As pessoas. As reações.'));
    root.append(element('p', 'people-intro', 'Conheça quem faz parte do Club e explore os emotes que cada pessoa enviou e salvou. Os perfis e as coleções ficam visíveis para quem tem conta.'));
    const form = element('form', 'people-search');
    const label = element('label', '', 'Encontrar uma pessoa');
    label.htmlFor = 'people-search-input';
    const field = element('div', 'people-search-field');
    field.append(icon('search'));
    const input = element('input');
    input.id = 'people-search-input';
    input.type = 'search';
    input.name = 'q';
    input.maxLength = 50;
    input.placeholder = 'Nome ou @usuário';
    input.value = searchDraft;
    input.autocomplete = 'off';
    input.addEventListener('input', () => { searchDraft = input.value; });
    field.append(input);
    const submit = element('button', 'button primary', 'Buscar');
    submit.type = 'submit';
    const searchRow = element('div', 'people-search-row');
    searchRow.append(field, submit);
    form.append(label, searchRow);
    form.addEventListener('submit', event => {
      event.preventDefault();
      query = input.value.trim().replace(/^@/, '');
      people = [];
      nextCursor = null;
      directoryLoaded = false;
      void loadDirectory(false, true);
    });
    root.append(form);
    if (error) root.append(status(error, true));
    const list = element('ul', 'people-list');
    list.setAttribute('aria-label', 'Pessoas do Club');
    for (const member of people) list.append(personRow(member));
    root.append(list);
    if (loading) root.append(status(people.length ? 'Carregando mais pessoas…' : 'Buscando pessoas do Club…'));
    else if (directoryLoaded && !people.length && !error) root.append(status(query ? 'Nenhuma pessoa encontrada. Experimente outro nome ou usuário.' : 'As pessoas cadastradas vão aparecer aqui.'));
    if (nextCursor && !error) {
      const more = button(loading ? 'Carregando…' : 'Mostrar mais pessoas', 'button secondary', () => void loadDirectory(true));
      more.id = 'people-more';
      more.disabled = loading;
      root.append(more);
    }
    if (unattributedUploadCount) root.append(element('p', 'people-history-note', 'Os perfis reúnem envios com autoria confirmada. Os envios antigos continuam disponíveis no catálogo da equipe.'));
  }

  function emoteRow(item) {
    const id = String(item.id || '');
    if (!/^\d{6,16}$/.test(id)) return null;
    const row = element('li', 'people-emote-row');
    const name = emoteName(id) || item.name;
    const copy = button('', 'people-emote', () => copyId(id));
    copy.setAttribute('aria-label', `Copiar ID de ${name || 'emote'}`);
    const image = element('img');
    image.src = safeImage(item.thumbnail);
    image.alt = '';
    image.width = 64;
    image.height = 64;
    image.loading = 'lazy';
    image.decoding = 'async';
    const text = element('span', 'people-emote-copy');
    text.append(element('strong', '', name || 'Emote'), element('span', '', `${item.category || 'Emote'} · ${id}`));
    const copyHint = element('span', 'people-copy-hint', 'Copiar ID');
    copyHint.append(icon('copy'));
    copy.append(image, text, copyHint);
    const external = element('a', 'people-emote-external');
    external.href = `https://www.roblox.com/catalog/${id}`;
    external.target = '_blank';
    external.rel = 'noopener noreferrer';
    external.setAttribute('aria-label', `Ver ${name || 'emote'} no Roblox (abre em outra aba)`);
    external.title = 'Ver no Roblox';
    external.append(icon('external'));
    row.append(copy, external);
    return row;
  }

  function changeTab(nextTab, focusTab = false) {
    if (tab === nextTab) return;
    tab = nextTab;
    items = [];
    nextOffset = null;
    profileLoaded = false;
    void loadProfile(false, false, focusTab);
  }

  function profile() {
    root.append(mobileMenu());
    const back = button('Todas as pessoas', 'people-back', () => {
      version++;
      mode = 'directory';
      loading = false;
      error = '';
      retryAction = null;
      render();
      focusHeading();
      if (!directoryLoaded) void loadDirectory();
    });
    back.prepend(icon('arrow'));
    root.append(back);
    if (person) {
      const header = heading(personName(person), 'PERFIL DO CLUB');
      const avatar = element('span', 'people-avatar people-profile-avatar', initials(personName(person)));
      avatar.setAttribute('aria-hidden', 'true');
      header.prepend(avatar);
      root.append(header);
      const meta = element('p', 'people-profile-meta');
      meta.append(element('strong', '', `@${person.username}`));
      const date = joinedDate(person.createdAt);
      if (date) meta.append(element('span', '', date));
      root.append(meta);
      const stats = element('div', 'people-profile-stats');
      stats.append(stat(person.uploadedCount, 'emotes enviados'), stat(person.savedCount, 'emotes salvos'));
      root.append(stats);
    } else root.append(heading(`@${selectedUsername}`, 'PERFIL DO CLUB'));
    const tabs = element('div', 'people-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Emotes do perfil');
    for (const [key, label] of [['uploaded', 'Enviados'], ['saved', 'Salvos']]) {
      const tabButton = button(label, '', () => changeTab(key, true));
      tabButton.id = `people-tab-${key}`;
      tabButton.setAttribute('role', 'tab');
      tabButton.setAttribute('aria-controls', 'people-emotes-panel');
      tabButton.setAttribute('aria-selected', String(tab === key));
      tabButton.tabIndex = tab === key ? 0 : -1;
      tabButton.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 'uploaded' : event.key === 'End' ? 'saved' : tab === 'uploaded' ? 'saved' : 'uploaded';
        if (next === tab) tabButton.focus();
        else changeTab(next, true);
      });
      tabs.append(tabButton);
    }
    root.append(tabs);
    const panel = element('div', 'people-emotes-panel');
    panel.id = 'people-emotes-panel';
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', `people-tab-${tab}`);
    panel.tabIndex = 0;
    if (tab === 'uploaded') panel.append(element('p', 'people-history-note', 'A lista reúne envios com autoria confirmada.'));
    else panel.append(element('p', 'people-history-note', 'A coleção desta pessoa, compartilhada com quem tem conta no Club.'));
    if (error) panel.append(status(error, true));
    const list = element('ul', 'people-emote-list');
    list.setAttribute('aria-label', tab === 'uploaded' ? 'Emotes enviados' : 'Emotes salvos');
    for (const item of items) {
      const row = emoteRow(item);
      if (row) list.append(row);
    }
    panel.append(list);
    if (loading) panel.append(status(items.length ? 'Carregando mais emotes…' : 'Carregando os emotes deste perfil…'));
    else if (profileLoaded && !items.length && !error) panel.append(status(tab === 'uploaded' ? 'Esta pessoa ainda não tem envios com autoria confirmada.' : 'Esta pessoa ainda não salvou emotes.'));
    if (profileLoaded && items.length) {
      const visible = element('p', 'people-visible-count', `${items.length} de ${total} ${total === 1 ? 'emote' : 'emotes'}`);
      visible.setAttribute('role', 'status');
      panel.append(visible);
    }
    if (nextOffset !== null && !error) {
      const more = button(loading ? 'Carregando…' : 'Mostrar mais emotes', 'button secondary', () => void loadProfile(true));
      more.id = 'people-emotes-more';
      more.disabled = loading;
      panel.append(more);
    }
    root.append(panel);
  }

  function render() {
    if (!active) return;
    root.replaceChildren();
    root.setAttribute('aria-busy', String(loading || !ready));
    if (!ready) {
      root.append(mobileMenu());
      root.append(heading('Pessoas do Club'), status('Carregando sua conta…'));
      return;
    }
    if (!identity) {
      root.append(mobileMenu());
      root.append(heading('Quem faz parte do Club.'));
      const gate = element('div', 'people-gate');
      gate.append(element('p', '', 'Entre na sua conta para conhecer as pessoas do Club e ver os emotes que elas enviaram e salvaram.'), button('Entrar ou criar conta', 'button primary', onOpenAccount));
      root.append(gate);
      return;
    }
    if (mode === 'directory') directory();
    else profile();
  }

  function mobileMenu() {
    const node = button('Opções da biblioteca', 'people-mobile-menu', () => {});
    node.id = 'people-mobile-menu';
    node.setAttribute('aria-controls', 'sidebar');
    node.setAttribute('aria-expanded', String(document.querySelector('#sidebar')?.classList.contains('mobile-open') || false));
    node.prepend(icon('grid'));
    return node;
  }

  async function loadDirectory(append = false, focusSearch = false) {
    if (!identity || !ready || !active) return;
    const previousCount = people.length;
    const requestVersion = ++version;
    loading = true;
    error = '';
    retryAction = () => void loadDirectory(append);
    render();
    if (focusSearch) root.querySelector('#people-search-input')?.focus({preventScroll: true});
    try {
      const params = new URLSearchParams({limit: String(PAGE_SIZE)});
      if (query) params.set('q', query);
      if (append && nextCursor) params.set('cursor', nextCursor);
      const data = await requestJSON(`/api/people?${params}`);
      if (requestVersion !== version) return;
      const received = (Array.isArray(data.people) ? data.people : []).filter(member => usernamePattern.test(String(member.username)));
      const seen = new Set(append ? people.map(member => member.username) : []);
      people = [...(append ? people : []), ...received.filter(member => !seen.has(member.username) && seen.add(member.username))];
      nextCursor = usernamePattern.test(String(data.nextCursor)) ? data.nextCursor : null;
      unattributedUploadCount = count(data.unattributedUploadCount);
      directoryLoaded = true;
    } catch (failure) {
      if (requestVersion !== version) return;
      error = failure.message || 'Não foi possível carregar as pessoas agora.';
    } finally {
      if (requestVersion === version) {
        loading = false;
        render();
        if (focusSearch) root.querySelector('#people-search-input')?.focus({preventScroll: true});
        if (append) (root.querySelectorAll('.people-person')[previousCount] || root.querySelector('#people-more') || root.querySelector('.people-status-error button') || root.querySelector('#people-title'))?.focus({preventScroll: true});
      }
    }
  }

  async function loadProfile(append = false, moveFocus = false, focusTab = false) {
    if (!identity || !ready || !active || !usernamePattern.test(selectedUsername)) return;
    const previousCount = items.length;
    const requestVersion = ++version;
    loading = true;
    error = '';
    retryAction = () => void loadProfile(append);
    render();
    if (moveFocus) focusHeading();
    if (focusTab) root.querySelector(`#people-tab-${tab}`)?.focus({preventScroll: true});
    try {
      const params = new URLSearchParams({tab, limit: String(PAGE_SIZE), offset: String(append && nextOffset !== null ? nextOffset : 0)});
      const data = await requestJSON(`/api/people/${encodeURIComponent(selectedUsername)}?${params}`);
      if (requestVersion !== version) return;
      person = data.person;
      const received = Array.isArray(data.items) ? data.items : [];
      const seen = new Set(append ? items.map(item => String(item.id)) : []);
      items = [...(append ? items : []), ...received.filter(item => !seen.has(String(item.id)) && seen.add(String(item.id)))];
      total = count(data.total);
      nextOffset = data.hasMore && Number.isSafeInteger(data.nextOffset) && data.nextOffset > 0 ? data.nextOffset : null;
      profileLoaded = true;
    } catch (failure) {
      if (requestVersion !== version) return;
      error = failure.message || 'Não foi possível carregar este perfil agora.';
    } finally {
      if (requestVersion === version) {
        loading = false;
        render();
        if (moveFocus) focusHeading();
        if (focusTab) root.querySelector(`#people-tab-${tab}`)?.focus({preventScroll: true});
        if (append) (root.querySelectorAll('.people-emote')[previousCount] || root.querySelector('#people-emotes-more') || root.querySelector('.people-status-error button') || root.querySelector('#people-title'))?.focus({preventScroll: true});
      }
    }
  }

  function open(username) {
    const name = String(username).toLowerCase();
    if (!usernamePattern.test(name)) return;
    version++;
    mode = 'profile';
    selectedUsername = name;
    tab = 'uploaded';
    person = null;
    items = [];
    nextOffset = null;
    profileLoaded = false;
    loading = false;
    error = '';
    render();
    focusHeading();
    void loadProfile(false, true);
  }

  function update({user, ready: nextReady, active: nextActive}) {
    const nextIdentity = user?.username || null;
    const identityChanged = identity !== nextIdentity;
    const readinessChanged = ready !== Boolean(nextReady);
    const nextIdentityName = String(user?.profile?.displayName || user?.name || nextIdentity || '');
    const identityNameChanged = identityName !== nextIdentityName;
    const becameActive = !active && Boolean(nextActive);
    if (identityChanged) {
      version++;
      identity = nextIdentity;
      mode = 'directory';
      selectedUsername = '';
      query = '';
      searchDraft = '';
      people = [];
      nextCursor = null;
      directoryLoaded = false;
      unattributedUploadCount = 0;
      person = null;
      items = [];
      nextOffset = null;
      profileLoaded = false;
      loading = false;
      error = '';
      retryAction = null;
      // Remove private content immediately, including while another view is open.
      root.replaceChildren();
    }
    identityName = nextIdentityName;
    if (identityNameChanged && identity) {
      people = people.map(member => member.username === identity ? {...member, displayName: identityName} : member);
      if (person?.username === identity) person = {...person, displayName: identityName};
    }
    if (ready && !nextReady && loading) {
      version++;
      loading = false;
    }
    if (active && !nextActive && loading) {
      version++;
      loading = false;
    }
    ready = Boolean(nextReady);
    active = Boolean(nextActive);
    root.hidden = !active;
    if (!active) return;
    if (identityChanged || becameActive || readinessChanged || identityNameChanged) {
      render();
      if (identity && ready) {
        if (mode === 'directory') void loadDirectory();
        else void loadProfile();
      }
    }
  }

  return {update, open};
}
