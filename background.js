'use strict';

// Загружаем content.js при каждом нажатии: это устраняет ошибку
// «Could not establish connection. Receiving end does not exist» после
// установки/обновления расширения без перезагрузки открытой страницы.
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id) return;

  const tabId = tab.id;
  const isVk = /^https?:\/\/(?:[^/]+\.)?vk\.(?:com|ru)(?:[/:?#]|$)/i.test(tab.url || '');
  if (!isVk) {
    await showBadge(tabId, 'VK', '#c0392b', 'Откройте страницу ВКонтакте, чтобы скопировать пост.');
    return;
  }

  try {
    // Повторное выполнение безопасно: внутри content.js стоит защита от дублей.
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js']
    });

    const result = await chrome.tabs.sendMessage(tabId, { action: 'copy_first_post' });
    if (!result?.ok) {
      // Подробная ошибка уже показана всплывающим сообщением на странице.
      console.warn('VK Copy Post:', result?.error || 'Не удалось обработать запись.');
      await showBadge(tabId, '!', '#c0392b', result?.error || 'Не удалось скопировать пост.');
    } else {
      await chrome.action.setBadgeText({ tabId, text: '' });
    }
  } catch (error) {
    console.error('VK Copy Post: ошибка при запуске', error);
    await showBadge(tabId, '!', '#c0392b', 'Не удалось запустить расширение. Проверьте доступ к сайту и обновите вкладку.');
  }
});

async function showBadge(tabId, text, color, title) {
  try {
    await Promise.all([
      chrome.action.setBadgeText({ tabId, text }),
      chrome.action.setBadgeBackgroundColor({ tabId, color }),
      chrome.action.setTitle({ tabId, title })
    ]);
  } catch (error) {
    console.warn('VK Copy Post: не удалось показать статус:', error);
  }
}
