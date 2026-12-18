(() => {
  'use strict';
  // Chrome может автоматически внедрить скрипт и повторно внедрить его при
  // нажатии на значок. Не создаём повторные наблюдатели и обработчики.
  if (globalThis.__DNO_VK_COPY_POST_33__) return;
  globalThis.__DNO_VK_COPY_POST_33__ = true;

  const POST_SELECTORS = [
    '[data-testid="post"]',
    '[data-post-id]',
    '.feed_row',
    '.wall_item',
    '.wall_post',
    '._post',
    'article[data-testid]',
    'article',
    '.post',
    '[data-testid="post-content-container"]'
  ];
  const POST_QUERY = POST_SELECTORS.join(', ');
  const TEXT_SELECTORS = [
    '[data-testid="showmoretext-in-expanded"]',
    '[data-testid="showmoretext"]',
    '[data-testid="post-text"]',
    '[data-testid="post_text"]',
    '[data-testid*="post-text"]',
    '[data-testid*="post_text"]',
    '[id^="text-"]',
    '.wall_post_text',
    '.wall_text',
    '.wk_text',
    '[class*="PostText__"]',
    '[class*="PostText"]',
    '[class*="postText"]',
    '[class*="vkitPostText"]',
    '[class*="wallPostText"]'
  ];
  const MORE_SELECTOR = [
    '[data-id="showMoreButton"]',
    '[data-testid="showmoretext-after"]',
    '.wall_post_more',
    '.v-wall-post__more',
    '[class*="PostTextMore"]'
  ].join(', ');
  const MENU_TRIGGER_SELECTOR = [
    '[data-testid="post_context_menu_toggle"]',
    '[data-testid*="post_context_menu"]',
    '[aria-label="Действия"]',
    '[aria-label="Ещё"]',
    '[aria-label="Еще"]',
    '[aria-label="Больше"]',
    '[aria-label="More"]',
    '[class*="PostHeaderActionsButton"]',
    '[class*="PostActionsButton"]'
  ].join(', ');
  const MENU_SELECTOR = [
    '[role="menu"]',
    '[class*="ActionSheet"]',
    '[class*="Dropdown"]',
    '[class*="Popover"]',
  ].join(', ');
  const MENU_ITEM_SELECTOR = [
    '[role="menuitem"]',
    '[role="menuitemcheckbox"]',
    '[class*="ActionSheetItem"]',
    '[class*="DropdownItem"]',
    '[class*="SimpleCell"]',
    '[class*="CellButton"]'
  ].join(', ');
  const REMOVE_EMOJI = true; // Поведение исходного расширения.
  let chosenPost = null;
  let toastTimer = 0;
  let menuScanQueued = false;
  let lastPostClick = null;
  let copying = false;

  const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));

  function showToast(message, error = false, duration = 3200) {
    document.getElementById('dno-vk-copy-toast')?.remove();
    const toast = document.createElement('div');
    toast.id = 'dno-vk-copy-toast';
    toast.textContent = message;
    Object.assign(toast.style, {
      position: 'fixed', bottom: '24px', right: '24px', maxWidth: '370px',
      padding: '13px 18px', color: '#fff', background: error ? '#b42318' : '#18794e',
      borderRadius: '9px', fontSize: '14px', lineHeight: '1.5',
      fontFamily: 'Arial, sans-serif', boxShadow: '0 4px 18px #0003',
      zIndex: '2147483647', whiteSpace: 'pre-wrap'
    });
    (document.body || document.documentElement).append(toast);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.remove(), duration);
  }

  function escapeHtml(value) {
    return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function stripEmoji(value) {
    if (!REMOVE_EMOJI) return value;
    try {
      return value.replace(/\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu, '')
        .replace(/[\uFE0F\u200D]/g, '');
    } catch (_) { return value; }
  }

  // Хэштеги исключаем из текста ДО формирования HTML, чтобы не затронуть
  // URL-адреса (в частности, #fragment), имена CSS-классов и атрибуты HTML.
  // VK использует теги как с обычным #тег, так и с адресацией #тег@clubname.
  function stripHashtags(value) {
    return value.replace(/(?<![\p{L}\p{N}_/#])#[\p{L}\p{N}_]+(?:@[\p{L}\p{N}_.-]+)?/gu, '');
  }

  function cleanText(value) {
    return stripHashtags(stripEmoji(value));
  }

  function safeUrl(value) {
    if (!value) return null;
    try {
      const base = location.origin === 'null' ? 'https://vk.com' : location.origin;
      const url = new URL(value, base);
      if (!['http:', 'https:'].includes(url.protocol)) return null;
      if (/^\/(?:away|away\.php)(?:\?|$)/i.test(url.pathname) &&
          /(^|\.)vk\.(com|ru)$/i.test(url.hostname)) {
        const destination = url.searchParams.get('to');
        if (destination) return safeUrl(destination);
      }
      return url.href;
    } catch (_) { return null; }
  }

  function findPostFor(node) {
    if (!(node instanceof Element)) return null;
    return node.closest(POST_QUERY);
  }

  function isRealPost(element) {
    if (!(element instanceof Element)) return false;
    if (element.closest('[data-ad-view], [data-ad-block-uid]')) return false;
    if (element.matches('[class*="FCThumb"]')) return false;
    if (element.querySelector('.wall_marked_as_ads, .PostHeaderSubtitle--ad, [data-testid="post-ad-mark"]')) return false;
    return true;
  }

  function looksLikePost(element) {
    if (!isRealPost(element)) return false;
    const hasText = TEXT_SELECTORS.some(selector => {
      const found = element.matches(selector) ? element : element.querySelector(selector);
      return !!found && !!found.textContent?.trim();
    });
    const hasMedia = !!element.querySelector('a[href*="photo"], [data-photo-id], [class*="Photo"] img');
    return hasText || hasMedia || !!element.querySelector('a[href*="wall-"]');
  }

  function getFirstPost() {
    const candidates = document.querySelectorAll(POST_QUERY);
    for (const candidate of candidates) {
      if (!looksLikePost(candidate)) continue;
      // Нужен внешний контейнер записи, если есть вложенная разметка.
      let root = candidate;
      let parent = root.parentElement?.closest(POST_QUERY);
      while (parent && isRealPost(parent) && looksLikePost(parent) &&
             !parent.matches('main, #page_body, #content')) {
        root = parent;
        parent = root.parentElement?.closest(POST_QUERY);
      }
      return root;
    }
    return null;
  }

  function getTextElement(post) {
    for (const selector of TEXT_SELECTORS) {
      const items = post.matches(selector) ? [post] : post.querySelectorAll(selector);
      for (const item of items) {
        if (item.textContent?.trim()) return item;
      }
    }

    // Резервный поиск на случай изменения классов в интерфейсе ВК.
    let best = null;
    let bestScore = 0;
    for (const item of post.querySelectorAll('div, span, p')) {
      if (item.closest('header, footer, nav, [role="button"], button, [class*="Header"], [class*="Footer"], [class*="Reaction"], [class*="Comment"]')) continue;
      const cls = `${item.className?.baseVal || item.className || ''} ${item.getAttribute('data-testid') || ''}`.toLowerCase();
      if (/author|avatar|counter|action|share|button|footer|header|reply|comment|repost/.test(cls)) continue;
      if (item.querySelectorAll('div, p').length > 6) continue;
      const count = item.textContent?.trim().length || 0;
      if (count < 15 || count > 20000) continue;
      const score = count + (/text|message|body|content/.test(cls) ? 250 : 0);
      if (score > bestScore) { best = item; bestScore = score; }
    }
    return best;
  }

  function renderTextNode(node) {
    if (node.nodeType === Node.TEXT_NODE) return escapeHtml(cleanText(node.textContent || ''));
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const element = node;
    if (element.matches(`${MORE_SELECTOR}, script, style, noscript, button, [hidden], [aria-hidden="true"]`)) return '';
    if (element.tagName === 'BR') return '\n';
    if (element.tagName === 'IMG') return escapeHtml(cleanText(element.getAttribute('alt') || ''));
    if (element.tagName === 'SVG') return '';
    if (element.tagName === 'A') {
      // ВК показывает хэштеги также как кликабельные ссылки: их удаляем целиком.
      const originalText = (element.textContent || '').trim();
      if (/^#[\p{L}\p{N}_]+(?:@[\p{L}\p{N}_.-]+)?$/u.test(originalText)) return '';
      const text = escapeHtml(cleanText(originalText).trim());
      if (!text) return '';
      const url = safeUrl(element.getAttribute('href'));
      return url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="font-size:16px;">${text}</a>` : text;
    }
    const content = [...element.childNodes].map(renderTextNode).join('');
    if (/^(DIV|P|LI|SECTION|ARTICLE|H[1-6])$/.test(element.tagName)) return `\n${content}\n`;
    return content;
  }

  function textToHtml(post) {
    const text = getTextElement(post);
    if (!text) return 'Текст записи не найден.';
    const html = renderTextNode(text)
      .replace(/\r/g, '')
      // После удаления хэштегов убираем оставленные пробелы и пустые строки.
      .replace(/ {2,}/g, ' ')
      // «Висячие» разделители, оставшиеся после удаления хэштегов.
      // Убираем |, окружённые пробелами/переносами, и | в начале/конце строки.
      .replace(/[ \t]*\|[ \t]*/g, ' ')
      .replace(/^[ \t]*\|[ \t]*$/gm, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return html ? html.replace(/\n/g, '<br>\n') : 'Текст записи не найден.';
  }

  function getHighResUrl(original) {
    const urlString = safeUrl(original);
    if (!urlString) return null;
    const url = new URL(urlString);
    const variants = url.searchParams.get('as');
    if (variants) {
      const biggest = variants.split(',').map(item => ({
        value: item,
        width: Number.parseInt(item.split('x')[0], 10) || 0
      })).sort((a, b) => b.width - a.width)[0];
      if (biggest?.width) url.searchParams.set('cs', biggest.value);
    }
    return url.href;
  }

  function extractImageUrl(img) {
    if (!img) return null;
    let url = img.getAttribute('data-src') || img.currentSrc || img.src || '';
    const srcset = img.getAttribute('srcset');
    if (srcset) {
      const images = srcset.split(',').map(part => part.trim().match(/^(\S+)\s+(\d+)w$/))
        .filter(Boolean).sort((a, b) => Number(b[2]) - Number(a[2]));
      if (images.length) url = images[0][1];
    }
    return getHighResUrl(url);
  }

  function collectImages(post) {
    const images = new Set();
    const photoAnchors = post.querySelectorAll('a[href*="photo"], a[href*="z=photo"], a[data-photo-id], [data-photo-id]');
    for (const anchor of photoAnchors) {
      for (const image of anchor.querySelectorAll('img')) {
        const url = extractImageUrl(image);
        if (url) images.add(url);
      }
      // Некоторые фотографии ВК представлены через CSS background-image.
      if (!anchor.querySelector('img')) {
        for (const element of [anchor, ...anchor.querySelectorAll('*')].slice(0, 20)) {
          const css = getComputedStyle(element).backgroundImage;
          const match = css && css.match(/^url\(["']?(.*?)["']?\)$/);
          const url = match && getHighResUrl(match[1]);
          if (url) images.add(url);
        }
      }
    }
    // Резерв для новых медиасеток без ссылки на photo-ID.
    if (!images.size) {
      for (const image of post.querySelectorAll('[class*="MediaGrid"] img, [class*="Photo"] img, [data-testid*="photo"] img')) {
        if (image.closest('[class*="Avatar"], [class*="avatar"], [class*="Author"], [class*="Emoji"]')) continue;
        const width = image.naturalWidth || Number(image.getAttribute('width')) || 0;
        if (width > 0 && width < 100) continue;
        const url = extractImageUrl(image);
        if (url) images.add(url);
      }
    }
    return [...images];
  }

  function createHtml(post) {
    const text = textToHtml(post);
    const images = collectImages(post);
    const styles = `<style type="text/css">
 .news-content p, .toggle .toggle-content p {font-size: 18px;}
 .news-content a {font-size: 16px !important;}
 table, th, td {border: 1px solid black; border-collapse: collapse;}
 table.center {width: 820px; margin-left: auto; margin-right: auto;}
 img {width: 600px; height: auto; max-width: 90vw; display: block; margin: 15px auto;}
 .style-anons {font-size: 18px;}
</style>`;
    const photos = images.map(url => `<p><img class="img-responsive center-block" src="${escapeHtml(url)}" /><p>`).join('\n');
    return `${styles}\n<div class="news-content">\n<p>${text}</p>\n\n${photos}${photos ? '\n' : ''}</div>`;
  }

  async function copyToClipboard(value) {
    let clipboardError;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(value);
        return true;
      } catch (error) { clipboardError = error; }
    }

    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.setAttribute('readonly', '');
    Object.assign(textarea.style, {
      position: 'fixed', top: '0', left: '0', width: '1px', height: '1px',
      opacity: '0', zIndex: '-1'
    });
    document.body.appendChild(textarea);
    const selection = document.getSelection();
    const ranges = selection ? [...Array(selection.rangeCount)].map((_, i) => selection.getRangeAt(i).cloneRange()) : [];
    const active = document.activeElement;
    try {
      textarea.focus();
      textarea.select();
      if (document.execCommand('copy')) return true;
    } finally {
      textarea.remove();
      try { active?.focus?.({ preventScroll: true }); } catch (_) { /* ignore */ }
      if (selection) {
        selection.removeAllRanges();
        for (const range of ranges) selection.addRange(range);
      }
    }
    throw clipboardError || new Error('Браузер не разрешил копирование в буфер обмена.');
  }

  function showManualCopy(value) {
    document.getElementById('dno-vk-copy-dialog')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'dno-vk-copy-dialog';
    Object.assign(overlay.style, {
      position: 'fixed', inset: '0', background: '#0008', display: 'grid',
      placeItems: 'center', zIndex: '2147483646'
    });
    const dialog = document.createElement('div');
    Object.assign(dialog.style, {
      background: '#fff', borderRadius: '12px', padding: '20px',
      width: 'min(700px, 90vw)', color: '#222', fontFamily: 'Arial, sans-serif'
    });
    const title = document.createElement('div');
    title.textContent = 'Не удалось автоматически скопировать HTML. Выделите код и нажмите Ctrl+C.';
    title.style.cssText = 'font-size:16px; margin-bottom:12px;';
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.style.cssText = 'width:100%;height:290px;box-sizing:border-box;resize:vertical;';
    const close = document.createElement('button');
    close.textContent = 'Закрыть';
    close.style.cssText = 'margin-top:12px;padding:8px 14px;cursor:pointer;';
    close.addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', event => { if (event.target === overlay) overlay.remove(); });
    dialog.append(title, textarea, close);
    overlay.append(dialog);
    document.body.append(overlay);
    textarea.focus();
    textarea.select();
  }

  async function expandPost(post) {
    let expanded = false;
    for (const button of post.querySelectorAll(MORE_SELECTOR)) {
      if (!button.isConnected || button.getAttribute('aria-expanded') === 'true') continue;
      try { button.click(); expanded = true; } catch (_) { /* VK may rerender */ }
    }
    if (expanded) await pause(400);
  }

  async function processPost(post) {
    if (copying) return { ok: false, error: 'Копирование уже выполняется.' };
    copying = true;
    try {
      if (!post?.isConnected) throw new Error('Запись больше не найдена на странице.');
      await expandPost(post);
      if (!post.isConnected) {
        post = getFirstPost();
        if (!post) throw new Error('Не удалось найти запись после раскрытия текста.');
      }
      const html = createHtml(post);
      try {
        await copyToClipboard(html);
      } catch (error) {
        showManualCopy(html);
        throw new Error(`HTML подготовлен, но браузер запретил копирование: ${error.message}`);
      }
      showToast('✓ HTML поста скопирован в буфер обмена');
      return { ok: true, imageCount: collectImages(post).length };
    } catch (error) {
      console.error('VK Copy Post:', error);
      showToast(`Не удалось скопировать запись: ${error.message}`, true, 5500);
      return { ok: false, error: error.message };
    } finally {
      copying = false;
    }
  }

  function findChosenPost(trigger) {
    const post = findPostFor(trigger);
    if (post && looksLikePost(post)) return post;
    // Если кнопка в шапке, а контент записи ниже — ищем внешнюю обёртку.
    let parent = trigger.parentElement;
    for (let depth = 0; parent && depth < 9; depth++, parent = parent.parentElement) {
      if (parent.matches(POST_QUERY) && looksLikePost(parent)) return parent;
    }
    return post;
  }

  // VK неоднократно менял структуру popup-меню. Вместо привязки только к
  // классам Dropdown / ActionSheet находим собственный пункт VK
  // «Скопировать ссылку» и добавляем команду *рядом с ним*.
  const VK_LINK_LABELS = new Set([
    'Скопировать ссылку', 'Копировать ссылку', 'Copy link', 'Copy post link'
  ]);
  const VK_OTHER_MENU_LABELS = /^(Редактировать|Опубликовать сейчас|Удалить|Закрепить|Открепить|Пожаловаться|Сохранить|Добавить в закладки|Скрыть|Copy link|Edit|Delete|Report|Publish)/i;

  function visible(node) {
    if (!(node instanceof Element) || !node.isConnected) return false;
    const rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    if (rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) return false;
    const css = getComputedStyle(node);
    return css.display !== 'none' && css.visibility !== 'hidden' && css.opacity !== '0';
  }

  function postByGeometry(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    let match = null;
    let minArea = Infinity;
    for (const candidate of document.querySelectorAll(POST_QUERY)) {
      if (!looksLikePost(candidate)) continue;
      const rect = candidate.getBoundingClientRect();
      if (rect.width < 180 || rect.height < 70) continue;
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
      const area = rect.width * rect.height;
      if (area < minArea) { match = candidate; minArea = area; }
    }
    return match;
  }

  function markMenuClick(event) {
    const target = event.target;
    if (!(target instanceof Element) || target.closest('.dno-vk-copy-menu-btn, #dno-vk-copy-dialog, #dno-vk-copy-toast')) return;

    // Запоминаем запись при ЛЮБОМ клике внутри её карточки. Это важно:
    // круглая кнопка с тремя точками на vk.ru не всегда имеет data-testid.
    const trigger = target.closest(MENU_TRIGGER_SELECTOR);
    const candidate = findChosenPost(trigger || target) || postByGeometry(event.clientX, event.clientY);
    if (candidate && looksLikePost(candidate)) {
      chosenPost = candidate;
      lastPostClick = { x: event.clientX, y: event.clientY };
    }
    queueMenuScan();
    // Меню может появиться в React-портале после завершения click.
    setTimeout(queueMenuScan, 90);
    setTimeout(queueMenuScan, 260);
  }

  function queueMenuScan() {
    if (menuScanQueued) return;
    menuScanQueued = true;
    requestAnimationFrame(() => {
      menuScanQueued = false;
      try { insertMenuButtons(); } catch (error) { console.warn('VK Copy Post: меню', error); }
    });
  }

  function menuItemSizeGood(node) {
    if (!visible(node)) return false;
    const rect = node.getBoundingClientRect();
    return rect.width >= 95 && rect.width <= 600 && rect.height >= 18 && rect.height <= 90;
  }

  function findNativeRow(labelNode) {
    let node = labelNode.parentElement;
    let fallback = null;
    for (let depth = 0; node && depth < 9; depth++, node = node.parentElement) {
      if (!menuItemSizeGood(node)) continue;
      const text = (node.textContent || '').replace(/\s+/g,' ').trim();
      // Контейнер не должен захватывать несколько команд меню.
      if (text.length > 80 || !text.includes(labelNode.textContent.trim())) continue;
      const parent = node.parentElement;
      if (!parent) continue;
      const otherItems = [...parent.children].filter(child => child !== node && visible(child) &&
        (child.textContent || '').trim().length > 1 && (child.textContent || '').trim().length < 100);
      if (otherItems.some(child => VK_OTHER_MENU_LABELS.test((child.textContent || '').trim()))) return node;
      if (otherItems.length >= 1 && /menu|dropdown|popover|action.?sheet|list/i.test(String(parent.className || '') + ' ' + (parent.getAttribute('role') || ''))) return node;
      if (!fallback && node.matches('button, a, [role="menuitem"], [role="button"], li')) fallback = node;
    }
    return fallback;
  }

  function findVisibleCopyLinks() {
    const result = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (!VK_LINK_LABELS.has((node.textContent || '').trim())) continue;
      const element = node.parentElement;
      if (!element || element.closest('#dno-vk-copy-dialog, #dno-vk-copy-toast, .dno-vk-copy-menu-btn')) continue;
      const row = findNativeRow(node);
      if (!row || !visible(row)) continue;
      // Не встраиваемся в пост, где фраза «Скопировать ссылку» — часть текста.
      if (row.closest('[data-testid="post-text"], [class*="PostText"], .wall_post_text')) continue;
      result.push({ row, labelNode: node });
    }
    return result;
  }

  function selectPostForMenu(menuRow) {
    if (chosenPost?.isConnected && looksLikePost(chosenPost)) return chosenPost;
    if (lastPostClick) {
      const hit = postByGeometry(lastPostClick.x, lastPostClick.y);
      if (hit) return hit;
    }
    // Для страниц с единственной публикацией (в том числе «Отложенные посты»)
    // используем её, если исходное нажатие не удалось сопоставить с карточкой.
    const posts = [...document.querySelectorAll(POST_QUERY)].filter(looksLikePost);
    if (!posts.length) return null;
    if (posts.length === 1) return posts[0];

    // В popup-портале меню позиционируется возле кнопки «три точки» записи.
    const rect = menuRow.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top;
    let best = null, distance = Infinity;
    for (const post of posts) {
      const r = post.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const candidateDistance = Math.abs(y - r.top) + Math.abs(x - r.right) * 0.25;
      if (candidateDistance < distance) { best = post; distance = candidateDistance; }
    }
    return best;
  }

  function cloneAsHtmlMenuRow(nativeRow, labelNode) {
    // Клонирование сохраняет оформление именно текущей версии ВК.
    const clone = nativeRow.cloneNode(true);
    clone.classList?.add('dno-vk-copy-menu-btn');
    clone.removeAttribute('id');
    clone.removeAttribute('href');
    clone.removeAttribute('onclick');
    if (clone instanceof HTMLButtonElement) clone.type = 'button';
    clone.setAttribute('role', 'menuitem');
    clone.setAttribute('tabindex', '0');
    clone.setAttribute('title', 'Скопировать HTML поста без хэштегов');
    clone.style.cursor = 'pointer';
    clone.querySelectorAll('[id], [href], [aria-controls], [data-testid], [onclick]').forEach(node => {
      node.removeAttribute('id');
      node.removeAttribute('href');
      node.removeAttribute('aria-controls');
      node.removeAttribute('data-testid');
      node.removeAttribute('onclick');
    });

    // Меняем только текст, сохраняя иконку и родные классы меню VK.
    const nodes = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
    let label;
    while ((label = nodes.nextNode())) {
      if (VK_LINK_LABELS.has((label.textContent || '').trim())) {
        label.textContent = label.textContent.replace(label.textContent.trim(), 'Скопировать HTML');
        break;
      }
    }
    if (!label) clone.textContent = 'Скопировать HTML';
    return clone;
  }

  function insertMenuButtons() {
    for (const {row, labelNode} of findVisibleCopyLinks()) {
      if (row.parentElement?.querySelector('.dno-vk-copy-menu-btn')) continue;
      const menuItem = cloneAsHtmlMenuRow(row, labelNode);
      const postAtOpen = selectPostForMenu(row);
      menuItem.addEventListener('click', event => {
        event.preventDefault();
        event.stopImmediatePropagation();
        const post = postAtOpen?.isConnected ? postAtOpen : selectPostForMenu(row);
        if (!post) {
          showToast('Не удалось определить публикацию для копирования.', true);
          return;
        }
        void processPost(post);
      }, true);
      menuItem.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          menuItem.click();
        }
      });
      row.insertAdjacentElement('afterend', menuItem);
    }
  }

  document.addEventListener('pointerdown', markMenuClick, true);
  document.addEventListener('click', markMenuClick, true);
  const observer = new MutationObserver(mutations => {
    // В VK меню часто размещается в отдельном React-портале в конце body.
    for (const mutation of mutations) {
      if (mutation.type === 'characterData' && VK_LINK_LABELS.has((mutation.target.textContent || '').trim())) {
        queueMenuScan(); return;
      }
      for (const added of mutation.addedNodes) {
        if (added.nodeType === Node.TEXT_NODE && VK_LINK_LABELS.has((added.textContent || '').trim())) {
          queueMenuScan(); return;
        }
        if (added.nodeType === Node.ELEMENT_NODE &&
            ((added.textContent || '').includes('Скопировать ссылку') ||
             (added.textContent || '').includes('Копировать ссылку') ||
             /menu|dropdown|popover|action.?sheet/i.test(String(added.className || '')))) {
          queueMenuScan(); return;
        }
      }
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  queueMenuScan(); // Если расширение подключилось при уже открытом меню.

  chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
    if (request?.action !== 'copy_first_post') return false;
    const post = getFirstPost();
    if (!post) {
      const error = 'Посты не найдены. Откройте ленту или страницу сообщества ВКонтакте.';
      showToast(error, true);
      sendResponse({ ok: false, error });
      return false;
    }
    void processPost(post).then(sendResponse);
    return true;
  });
})();
