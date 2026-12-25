// Static help only. Never resolve a user profile, read a log or repeat untrusted input.
import { diagnosticCodes, rpcError } from './diagnostics.js';
import { targetReasons } from './targets.js';
import { presentationNotice } from './presentation.js';

const descriptions = ['RS_SCHEMA_TITLE', 'RS_DESCRIPTION_PERIOD', 'RS_DESCRIPTION_SPACING', 'RS_DESCRIPTION_CHANGED'];
const codes = [...diagnosticCodes, ...Object.keys(targetReasons), 'target-matched', ...descriptions];
const review = 'Сравните определения командой rugsnare diff. Подтверждайте сервер только после проверки всех изменений. Затем перезапустите прокси.';
const revoke = 'Согласуйте восстановление доступа с оператором. Проверьте .rugsnare/revocations.json. Отзыв остаётся в силе до конца сеанса прокси.';
const uncertain = 'До повтора проверьте состояние на сервере и журнал операций. При повторной отправке действие может выполниться дважды.';
const renew = 'Проверьте назначение независимо от клиента. Сверьте его с rugsnare target list. Если нужна новая привязка, сохраните исходные ограничения --context и --once. Перезапустите прокси после подтверждения.';
const compare = 'Запустите rugsnare diff и проверьте формулировку и контракт перед подтверждением.';

const ru = {
  'profile-denied': ['Профиль доступа не разрешает этот инструмент.', 'Попросите оператора проверить сервер и инструмент в .rugsnare/access-profiles.json.'],
  'no-signed-approval': ['Для инструмента нет подтверждённого определения с действительной подписью.', review],
  'invalid-approval-time': ['Время подтверждения отсутствует, некорректно или находится в будущем.', 'Проверьте системные часы и подписанное определение до повторного подтверждения.'],
  'approval-expired': ['Срок действия подтверждения инструмента истёк.', review],
  'revocation-state-unavailable': ['Список отзывов доступа пропал, повреждён, недоступен или слишком велик.', 'Восстановите корректный файл .rugsnare/revocations.json и проверьте права чтения. Ранее введённые запреты сохраняются до конца сеанса.'],
  'server-revoked': ['Оператор отозвал доступ ко всем инструментам сервера.', revoke],
  'tool-revoked': ['Оператор отозвал доступ к этому инструменту.', revoke],
  'tool-unapproved': ['Для этого имени нет подтверждённого определения инструмента.', review],
  'contract-changed': ['Определение инструмента отличается от подтверждённого.', review],
  'catalog-changed': ['Включён карантин всего каталога. Изменился состав инструментов или существенная часть определения.', review],
  'catalog-refreshing': ['Прокси ещё получает обновлённый список инструментов.', 'Дождитесь окончания обновления и проверьте список через tools/list.'],
  'catalog-unavailable': ['Не удалось получить корректный список инструментов вовремя.', 'Проверьте сервер и переподключитесь для получения полного списка.'],
  'tool-returned': ['Инструмент исчезал из полного каталога и заблокирован до конца сеанса прокси.', 'Перед перезапуском проверьте сервер, область доступа и актуальное определение инструмента.'],
  'tool-absent': ['Обновлённый каталог не разрешает вызов под этим именем.', 'Обновите tools/list и сверьте сервер и имя инструмента.'],
  'tool-undeclared': ['В текущем сеансе сервер не объявлял этот инструмент через tools/list.', 'Обновите список и уточните точное имя инструмента у оператора.'],
  'tool-disabled': ['Оператор отключил инструмент в policies.json.', 'Уточните причину запрета у оператора. Повторный вызов не снимает ограничение.'],
  'policy-denied': ['Вызов запрещён правилом безопасности.', 'Проверьте входные параметры и указанное правило в policies.json или во встроенной политике.'],
  'policy-approval-required': ['Правило требует проверки операции человеком.', 'Обратитесь к оператору. Прокси не открывает диалог подтверждения.'],
  'budget-exceeded': ['Превышено допустимое число вызовов за сеанс.', 'Остановите автоматические повторы. Проверьте, нет ли цикла, и согласуйте лимит с оператором.'],
  'batch-rejected': ['Режим enforce не допускает пакеты запросов JSON-RPC.', 'Отправляйте каждый запрос отдельно.'],
  'access-auth-required': ['Локальный прокси не получил действительных данных авторизации.', 'Настройте в клиенте локальный токен профиля. Используйте отдельные учётные данные для удалённого сервера.'],
  'cross-origin-rejected': ['Адрес источника запроса не соответствует локальному прокси.', 'Подключитесь доверенным локальным клиентом по адресу, который вывел прокси.'],
  'request-too-large': ['Размер HTTP-запроса превысил 5 МиБ.', 'Уменьшите размер запроса перед отправкой.'],
  'invalid-json': ['Запрос содержит некорректный JSON.', 'Проверьте кодировку и полноту запроса.'],
  'invalid-request': ['Ожидался объект JSON-RPC.', 'Проверьте формат запроса и способ подключения клиента.'],
  'proxy-fail-closed': ['Из-за внутренней ошибки прокси не смог завершить проверку.', 'Проверьте запрос, конфигурацию и журнал прокси до повтора.'],
  'upstream-start': ['Не удалось запустить локальный MCP-сервер.', 'Проверьте команду запуска, рабочую папку, переменную PATH и права на запуск файла. Затем перезапустите прокси.'],
  'upstream-unknown': ['Надёжного ответа сервера нет.', uncertain],
  'upstream-timeout': ['Истекло время ожидания ответа сервера.', uncertain],
  'upstream-mismatch': ['Идентификатор ответа не совпал с идентификатором запроса.', uncertain],
  'upstream-too-large': ['Размер ответа сервера превысил 5 МиБ.', uncertain],
  'target-missing': ['В запросе отсутствует корректный идентификатор назначения.', 'Передайте точный подтверждённый идентификатор строкой в нужном поле. Не полагайтесь на рабочую область по умолчанию.'],
  'target-changed': ['Идентификатор назначения в запросе или доверенном контексте отличается от подтверждённого.', renew],
  'target-endpoint': ['Команда запуска, её аргументы или URL сервера отличаются от подписанной конфигурации.', 'Сверьте --name, команду запуска с аргументами или адрес сервера с доверенной конфигурацией до повторного запуска.'],
  'target-unavailable': ['Файл доверенного контекста отсутствует, недоступен или повреждён.', 'Восстановите файл в .rugsnare/contexts и сверьте текущее назначение с оператором.'],
  'target-stale': ['Привязка относится к другому контракту инструмента.', 'Проверьте изменения командой rugsnare diff. ' + renew],
  'target-state-changed': ['Во время сеанса изменился или стал недоступен список подтверждённых назначений.', 'Проверьте подписанные привязки через rugsnare target list и перезапустите прокси.'],
  'target-consumed': ['Разовое разрешение зарезервировано предыдущим вызовом. Это не доказывает выполнение операции.', 'Проверьте результат предыдущей операции до запроса нового разрешения. Повтор может привести к двойной записи.'],
  'target-use-unavailable': ['Прокси не смог зарезервировать разовое разрешение.', 'Проверьте доступ к .rugsnare/target-uses и место на диске. Сверьте результат предыдущей операции до повтора.'],
  'target-matched': ['Проверяемый идентификатор совпал с подтверждённым.', 'Если нужно подтвердить выполнение, проверьте журнал и состояние у исполнителя операции.'],
  RS_SCHEMA_TITLE: ['Изменился только автоматически созданный заголовок входной схемы.', compare],
  RS_DESCRIPTION_PERIOD: ['В простом описании изменилась только точка в конце.', compare],
  RS_DESCRIPTION_SPACING: ['В простом описании изменилось только количество пробелов между словами.', compare],
  RS_DESCRIPTION_CHANGED: ['Текст описания изменился. Упрощённое сравнение не применимо.', compare],
};

function english(code) {
  if (Object.hasOwn(targetReasons, code)) return targetReasons[code];
  if (code === 'target-matched') return ['The checked destination ID matched the approved ID.', 'Check the executor and its audit log for independent evidence of the outcome.'];
  if (descriptions.includes(code)) {
    const text = presentationNotice(code, 'strict');
    return [text.slice(0, text.indexOf('.') + 1), 'Use rugsnare diff to inspect the wording and contract before approving.'];
  }
  const { message, data } = rpcError(code);
  return [message.replace(/^(?:\[[^\]]+\] )+/, '').replace(data.action, '').trim(), data.action];
}

function effect(code, russian) {
  if (code === 'upstream-start') return russian
    ? 'Сеанс завершён до запуска сервера. Прокси не передал ему запросы.'
    : 'The session stopped before the server could receive requests.';
  if (code === 'target-endpoint') return russian
    ? 'В режиме проверки цели enforce прокси не запускается. В observe он выводит предупреждение.'
    : 'Target mode enforce stops proxy startup. Target mode observe only warns.';
  if (Object.hasOwn(targetReasons, code)) return russian
    ? 'В режиме проверки цели enforce прокси блокирует вызов, в observe только предупреждает. Другие проверки действуют независимо.'
    : 'Target mode enforce blocks the call. Target mode observe only warns. Other checks still apply.';
  if (code === 'target-matched') return russian
    ? 'Проверка цели пройдена. Она не доказывает, что сервер выполнил действие по указанному адресу.'
    : 'The target check passed. It cannot prove the server acted on that destination.';
  if (code === 'RS_DESCRIPTION_CHANGED') return russian
    ? 'Прокси в режиме enforce помещает изменённый инструмент в карантин. В observe изменение вызывает предупреждение.'
    : 'Enforce mode quarantines the changed tool. Observe mode reports the change.';
  if (descriptions.includes(code)) return russian
    ? 'Режим strict отмечает правку как изменение, и в режиме enforce инструмент попадает в карантин. В reviewed-text клиент получает прежнее проверенное описание. Остальные проверки сохраняются.'
    : 'Strict comparison flags the edit and enforce mode quarantines the tool. With reviewed-text, the client sees the approved text. Other checks still apply.';
  if (rpcError(code).data.outcome === 'unknown') return russian
    ? 'Результат неизвестен. Операция могла выполниться.'
    : 'Outcome unknown. A failed reply does not establish that the operation was cancelled.';
  return russian ? 'Прокси заблокировал запрос до отправки на сервер.' : 'The proxy blocked this request before forwarding it.';
}

function modes(russian) {
  return russian ? `Как выбрать режим прокси

Контракт инструмента, --mode
  observe   Сообщить об изменении. По умолчанию, если настройка не изменена.
  enforce   Скрыть изменённый или неподтверждённый инструмент и блокировать вызов.
  Отзыв доступа и отключение инструмента действуют в обоих режимах.

Цель операции, --target-mode
  off       Не сверять назначение. Режим по умолчанию.
  observe   Предупредить о несовпадении. Запрос может дойти до сервера.
  enforce   Остановить вызов при несовпадении или невозможности проверки.
  Оба активных режима требуют подписанной привязки для выбранного сервера.
  Проверяются только указанные инструменты. Сервер должен использовать явный ID.
  rugsnare target list показывает ID и состояние разрешения. Не публикуйте вывод.
  rugsnare target approve заменяет привязку. Сохраните нужные параметры.
  --context сверяет ID с файлом оператора перед вызовом.
  --once разрешает одну отправку в enforce, даже если ответ потерян.

Описание, --cosmetic-mode
  strict          Проверять каждую правку. Режим по умолчанию.
  reviewed-text   Показывать прежний текст при допустимой правке пробелов
                  между словами, конечной точки или заголовка входной схемы,
                  созданного по имени инструмента.
  Для reviewed-text и проверки цели в enforce нужны --mode enforce и
  подписанные определения. Обе проверки работают независимо.

При проблемах
  rugsnare diff сравнивает текущие определения с сохранёнными.
  rugsnare explain list --lang ru показывает коды и причины.
  Вызов с результатом unknown мог выполниться. Перед повтором проверьте сервер.` :
    `Choosing proxy modes

Tool contract, --mode
  observe   Report changes. This is the default unless configured otherwise.
  enforce   Quarantine changed or unapproved tools and block calls to them.
  Revocations and disabled tools apply in both modes.

Destination, --target-mode
  off       Skip destination checks. This is the default.
  observe   Warn on a mismatch. The call may still reach the server.
  enforce   Block a mismatch or an unverifiable destination.
  Both active modes require signed approvals for this server. Only selected
  tools are checked. The server must honor the explicit ID.
  rugsnare target list shows IDs and status. Keep its output private.
  rugsnare target approve replaces the restriction. Repeat the required flags.
  --context checks the operator file before a call.
  --once allows one submission in enforce even if the reply is lost.

Description, --cosmetic-mode
  strict          Review every edit. This is the default.
  reviewed-text   Keep approved wording for eligible changes to spaces
                  between words, a final period or a generated input schema title.
  Both reviewed-text and target enforcement need --mode enforce and signed
  tool definitions. You can use either check independently.

Troubleshooting
  rugsnare diff compares current and saved definitions.
  rugsnare explain list shows codes and causes.
  A call with outcome unknown may have run. Verify before retrying.`;
}

export function cmdExplain(argv, print = console.log) {
  let lang, code;
  const usage = 'rugsnare explain REASON [--lang en|ru]';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--lang') {
      if (lang || !['en', 'ru'].includes(argv[i + 1])) throw new Error('Specify --lang en or --lang ru once.');
      lang = argv[++i];
    } else if (code === undefined) code = argv[i];
    else throw new Error('Expected one reason code. ' + usage);
  }
  const russian = lang === 'ru';
  const lookup = name => russian ? ru[name] : english(name);
  if (code === undefined || ['--help', '-h', 'help'].includes(code)) {
    print([usage, 'rugsnare explain list [--lang en|ru]', 'rugsnare explain modes [--lang en|ru]', '',
      russian ? 'Скопируйте только код из error.data.reason или журнала. Команда работает локально и не изменяет настройки.'
        : 'Copy only the code from error.data.reason or the event log. This offline lookup does not change settings.',
      russian ? 'rugsnare explain target-changed --lang ru' : 'rugsnare explain target-changed'].join('\n'));
    return;
  }
  if (code === 'modes') return print(modes(russian));
  if (code === 'list' || code === '--list') {
    print(codes.map(name => name + '  ' + lookup(name)[0]).join('\n'));
    return;
  }
  if (!codes.includes(code)) throw new Error(russian
    ? 'Неизвестный код. Посмотрите список через rugsnare explain list --lang ru.'
    : 'Unknown reason. Run rugsnare explain list to see the available codes.');
  const [detail, action] = lookup(code);
  print([code, detail, '', russian ? 'Что произошло' : 'Effect', effect(code, russian),
    '', russian ? 'Что делать' : 'Next step', action].join('\n'));
}
