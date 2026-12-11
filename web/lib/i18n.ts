"use client";

import { useSyncExternalStore } from "react";

// Pilot locales are a DEC-01 decision; Russian and English are candidates. Keys stay in one place.
const ru = {
  appName: "BrewFlow",
  login: "Логин",
  credential: "PIN или пароль",
  signIn: "Войти",
  signOut: "Выйти",
  wrongCredential: "Неверный логин или PIN.",
  locked: "Учётная запись заблокирована. Попросите менеджера сбросить PIN.",
  offline: "Нет связи с сервером. Проверьте сеть.",
  changeTitle: "Смените временный PIN или пароль",
  current: "Текущий",
  next: "Новый",
  save: "Сохранить",
  trainingBanner: "РЕЖИМ ОБУЧЕНИЯ — заказы не являются продажами",
  menu: "Меню",
  noProducts: "В меню нет товаров.",
  soldOut: "нет в наличии",
  lowStock: "мало",
  cart: "Корзина",
  cartEmpty: "Корзина пуста.",
  provisional: "Примерная сумма. Точную покажем на следующем шаге.",
  getQuote: "Рассчитать",
  add: "Добавить",
  cancel: "Отмена",
  choose: "выберите",
  quantity: "Кол-во",
  remove: "Убрать",
  total: "Итого",
  confirmTitle: "Оплата",
  quoteRef: "Код для менеджера",
  expiresAt: "Действует до",
  method: "Способ оплаты",
  externalReference: "Номер чека / ссылки (необязательно)",
  attest: "Я провёл(а) оплату на ККМ или терминале на сумму",
  recordOrder: "Записать заказ",
  recordedNotVerified: "Записано сотрудником, не проверено системой.",
  timeoutTitle: "Ответ не получен",
  timeoutBody: "Не проводите оплату повторно. Проверьте, записан ли заказ.",
  checkStatus: "Проверить заказ",
  expiredTitle: "Расчёт просрочен",
  expiredBody: "Не проводите оплату повторно и не создавайте новый расчёт. Назовите менеджеру код:",
  consumedTitle: "Заказ по этому расчёту уже записан",
  openOrder: "Открыть заказ",
  recoverTitle: "Восстановление по ключу",
  notFoundYet: "Заказ с этим ключом не найден. Можно повторить ту же отправку с тем же ключом.",
  repeatSame: "Повторить ту же отправку",
  noPending: "Нет незавершённой отправки.",
  newOrder: "Новый заказ",
  order: "Заказ",
  status: "Статус",
  corrections: "Исправления",
  kds: "Кухня",
  noTickets: "Нет открытых заказов.",
  lastUpdated: "Обновлено",
  stale: "Нет связи с потоком событий — данные могут быть устаревшими. Переподключение…",
  start: "Начать",
  ready: "Готово",
  clear: "Выдан",
  NEW: "НОВЫЙ",
  PREPARING: "ГОТОВИТСЯ",
  READY: "ГОТОВ",
  CLEARED: "ВЫДАН",
  CANCELLED: "ОТМЕНЁН",
  TRAINING: "Обучение",
  CASH: "Наличные",
  EXTERNAL_CARD: "Карта (терминал)",
  EXTERNAL_QR: "QR",
  roleNoScreen: "Для вашей роли здесь нет экрана.",
  suggestedAddOn: "Часто берут вместе",
  posTab: "Касса",
  attestStep: "Проведите оплату на ККМ или терминале",
  attestTraining: "Понятно: в рабочем режиме здесь я провожу оплату на ККМ на сумму",
  attestStepTraining: "Тренировка оплаты",
  trainingPayNote: "В рабочем режиме на этом шаге вы проводите оплату на ККМ и только потом ставите галочку.",
  trainingMethod: "Учебный заказ: оплата не принимается.",
  orderSummary: "Состав заказа",
  stepDone: "готово",
  sentToKitchen: "Заказ на кухне. Назовите гостю номер",
  status_TRAINING: "учебный",
  status_RECORDED: "записан",
  status_EXCEPTION: "восстановлен",
  recordStep: "Запишите заказ",
  loginTagline: "Касса, кухня и смена одного кафе. Войдите под своим логином.",
  role_CASHIER: "Кассир",
  role_BARISTA: "Бариста",
  role_ADMIN: "Администратор",
  waiting: "ждёт",
  minutesShort: "мин",
  hoursShort: "ч",
  daysShort: "дн",
  linesCount: "позиций",
  clearCart: "Очистить",
  inCart: "в корзине",
  editOrder: "Изменить заказ",
  movedByOther: "его уже передвинул другой сотрудник. Доска обновлена.",
  dismiss: "Понятно",
  fewer: "Меньше",
  more: "Больше",
  addSuggested: "Добавить доп.",
} as const;

export type MessageKey = keyof typeof ru;

const en: Record<MessageKey, string> = {
  appName: "BrewFlow",
  login: "Login",
  credential: "PIN or password",
  signIn: "Sign in",
  signOut: "Sign out",
  wrongCredential: "Login or PIN is wrong.",
  locked: "This account is locked. Ask a manager to reset the PIN.",
  offline: "No connection to the server. Check the network.",
  changeTitle: "Change your temporary PIN or password",
  current: "Current",
  next: "New",
  save: "Save",
  trainingBanner: "TRAINING MODE — orders are not sales",
  menu: "Menu",
  noProducts: "No products in the menu.",
  soldOut: "sold out",
  lowStock: "low",
  cart: "Cart",
  cartEmpty: "The cart is empty.",
  provisional: "Approximate total. The exact one is on the next step.",
  getQuote: "Get quote",
  add: "Add",
  cancel: "Cancel",
  choose: "choose",
  quantity: "Qty",
  remove: "Remove",
  total: "Total",
  confirmTitle: "Payment",
  quoteRef: "Manager code",
  expiresAt: "Valid until",
  method: "Payment method",
  externalReference: "Receipt / reference number (optional)",
  attest: "I took the payment on the KKM or terminal for",
  recordOrder: "Record order",
  recordedNotVerified: "Recorded by staff, not verified by the system.",
  timeoutTitle: "No response",
  timeoutBody: "Do not repeat the payment. Check whether the order was recorded.",
  checkStatus: "Check the order",
  expiredTitle: "The quote expired",
  expiredBody: "Do not repeat the payment or start a new quote. Give the manager this code:",
  consumedTitle: "This quote already has an order",
  openOrder: "Open order",
  recoverTitle: "Recover by key",
  notFoundYet: "No order with this key yet. You may repeat the same submit with the same key.",
  repeatSame: "Repeat the same submit",
  noPending: "No unfinished submit.",
  newOrder: "New order",
  order: "Order",
  status: "Status",
  corrections: "Corrections",
  kds: "Kitchen",
  noTickets: "No open tickets.",
  lastUpdated: "Updated",
  stale: "Event stream lost — the board may be stale. Reconnecting…",
  start: "Start",
  ready: "Ready",
  clear: "Clear",
  NEW: "NEW",
  PREPARING: "PREPARING",
  READY: "READY",
  CLEARED: "CLEARED",
  CANCELLED: "CANCELLED",
  TRAINING: "Training",
  CASH: "Cash",
  EXTERNAL_CARD: "Card (terminal)",
  EXTERNAL_QR: "QR",
  roleNoScreen: "There is no screen here for your role.",
  suggestedAddOn: "Often ordered together",
  posTab: "Till",
  attestStep: "Take the payment on the KKM or terminal",
  attestTraining: "Understood: in live mode I take the payment on the KKM here, for",
  attestStepTraining: "Payment practice",
  trainingPayNote: "In live mode you take the payment on the KKM at this step, and only then tick the box.",
  trainingMethod: "Training order: no payment is taken.",
  orderSummary: "Order",
  stepDone: "done",
  sentToKitchen: "The order is in the kitchen. Tell the guest number",
  status_TRAINING: "training",
  status_RECORDED: "recorded",
  status_EXCEPTION: "recovered",
  recordStep: "Record the order",
  loginTagline: "Till, kitchen and shift for one cafe. Sign in with your own login.",
  role_CASHIER: "Cashier",
  role_BARISTA: "Barista",
  role_ADMIN: "Admin",
  waiting: "waiting",
  minutesShort: "min",
  hoursShort: "h",
  daysShort: "d",
  linesCount: "items",
  clearCart: "Clear",
  inCart: "in the cart",
  editOrder: "Change the order",
  movedByOther: "another person already moved it. The board is up to date.",
  dismiss: "OK",
  fewer: "Fewer",
  more: "More",
  addSuggested: "Add suggestion",
};

type Locale = "ru" | "en";
const KEY = "bf.locale";
const listeners = new Set<() => void>();

function readLocale(): Locale {
  try {
    return localStorage.getItem(KEY) === "en" ? "en" : "ru";
  } catch {
    return "ru";
  }
}

export function setLocale(locale: Locale) {
  try {
    localStorage.setItem(KEY, locale);
  } catch {
    // storage unavailable: keep the default
  }
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function useLocale(): Locale {
  return useSyncExternalStore(subscribe, readLocale, () => "ru");
}

// One function per locale, created once: screens list `t` in effect dependencies, so a new function on every
// render would re-run their data loads in a loop.
const tRu = (key: MessageKey): string => ru[key];
const tEn = (key: MessageKey): string => en[key];
const trRu = (...pair: [ruText: string, enText: string]): string => pair[0];
const trEn = (...pair: [ruText: string, enText: string]): string => pair[1];

export function useT() {
  return useLocale() === "en" ? tEn : tRu;
}

/** Inline pair for admin screens: tr("Русский", "English"). */
export function useTr() {
  return useLocale() === "en" ? trEn : trRu;
}
