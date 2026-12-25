# Поиск и починка настоящих ошибок: B01–B24 (владелец 25.12.2026)

Владелец: «максимально в 10 раз увеличь кодекс работу. Чтобы все было четко тоже». Это 24 отдельные задачи
для Codex, их файлы не пересекаются, поэтому можно запускать все сразу. Уровень у всех — «Среднее».

## Правила для каждой задачи

1. Пройди экран как обычный клиент или сотрудник салона по сценариям ниже и найди **настоящие ошибки**: потерянные
   или чужие данные, двойные действия, неверные суммы и время, вылеты, тупики, обрезанный или непонятный текст,
   старые данные после нового ответа, кнопка, которая ничего не делает.
2. На каждую ошибку сначала тест, который падает, потом починка причины. В описании PR: что делал человек, что
   было, что стало. Не больше 8 ошибок в одном PR, начиная с самых вредных.
3. Нет доказанной ошибки — **не открывать PR**, а в чате перечислить, что проверено. PR только с тестами,
   перестановкой кода или мелкой полировкой по этому списку не делать.
4. Менять только свои файлы, их тесты и `apps/web/e2e`. Нужен чужой файл или сервер — ничего в нём не менять, записать в
   описание PR («Нужно от Claude: …»). Строки `locales/` добавлять только при настоящей нужде.
5. Не добавлять функций, не менять одобренный вид, порядок и смысл экранов. Идеи — в описание PR.
6. Без ослабления и пропуска тестов. На телефоне нет `Intl.PluralRules` и `NumberFormat.formatToParts`; iOS не открывает
   второе окно, пока закрывается первое. Проверить 320 px и шрифт 200 % на экране, который изменил.
7. Все проверки зелёные, один PR на задачу. Изменения денег, прав или данных клиента вливает Claude после
   проверки; остальное — загрузчик по обычным правилам.

Не трогать (делает Claude): «Итог дня», касса, отчёты, «Команда» и проценты, `BusinessMenu.tsx`, `MenuDetail.tsx`,
`ToHandSection.tsx`, `ShippingCheckout.tsx`, `apps/api`, `apps/web` кроме `e2e`.

## Задачи

### B01 — главная (`mobile-client`)

Ветка `codex/b01-client-bugs`. Файлы (от `apps/mobile-client/src/`): `screens/HomeScreen.tsx`, `screens/home/`, `screens/NearbySalons.tsx`, `screens/RecentSalons.tsx`, `screens/homeWords.ts`, `recent.ts`, `location.ts`, `clientLocation.ts`, `clientLocation.native.ts`.

Сценарии: Клиент открывает приложение: без геолокации, с запретом, с медленным ответом, после смены города и языка; быстро переключает категории. [факт] Город, выбранный на Главной, не передаётся в поиск: передать его (поиск — `CatalogScreen.tsx`, задача B02; если нужна правка там, описать её в PR).

### B02 — поиск салонов и карта (`mobile-client`)

Ветка `codex/b02-client-bugs`. Файлы (от `apps/mobile-client/src/`): `screens/CatalogScreen.tsx`, `SalonMap.tsx`, `map.ts`, `OpenNow.tsx`.

Сценарии: Ищет салон с опечаткой, польскими буквами и кириллицей, меняет фильтры во время загрузки, открывает карту, возвращается назад: поиск и место в списке не теряются, старый ответ не затирает новый.

### B03 — страница салона (`mobile-client`)

Ветка `codex/b03-client-bugs`. Файлы (от `apps/mobile-client/src/`): `screens/SalonScreen.tsx`, `screens/SalonTabs.tsx`, `screens/SalonAction.tsx`, `screens/SalonReviews.tsx`, `screens/SalonTierRow.tsx`, `screens/ServiceCard.tsx`, `screens/salonSections.ts`, `ReviewCard.tsx`, `SalonPhotos.tsx`, `salon.ts`, `salonReviews.ts`.

Сценарии: Салон без фото, без отзывов, с 200 услугами, закрытый сегодня, в другом часовом поясе; цена «от», длинные названия.

### B04 — запись (`mobile-client`)

Ветка `codex/b04-client-bugs`. Файлы (от `apps/mobile-client/src/`): `screens/BookingScreen.tsx`, `screens/booking/`, `screens/DiscountedTime.tsx`, `screens/BookingProductsCard.tsx`, `screens/bookingProductsWords.ts`, `booking.ts`, `bookingProducts.ts`, `bookedVisit.ts`.

Сценарии: Время заняли, пока клиент думал; двойное нажатие «Записаться»; выход посередине; истёкший вход; переход через полночь и смену часов. [факт] Промокод вписан, но не применён: запись уходит без скидки и без слова об этом. Перед записью применить его или показать ошибку под полем.

### B05 — мои визиты (`mobile-client`)

Ветка `codex/b05-client-bugs`. Файлы (от `apps/mobile-client/src/`): `screens/VisitsScreen.tsx`, `screens/visitRows.ts`, `screens/visitCardWords.ts`, `screens/MoveProductsCard.tsx`, `screens/OpenBooking.tsx`, `screens/VisitLinkButton.tsx`, `screens/useBatchedRows.ts`.

Сценарии: Много визитов, отмена и перенос с двух телефонов, визит начался или прошёл, пока список открыт; обновление жестом при плохой сети.

### B06 — карточка визита (`mobile-client`)

Ветка `codex/b06-client-bugs`. Файлы (от `apps/mobile-client/src/`): `screens/VisitScreen.tsx`, `screens/visitChanges.tsx`, `screens/VisitProductsCard.tsx`, `screens/visitProductsWords.ts`, `screens/UsedProductsCard.tsx`, `visitQuantity.ts`, `deepLink.ts`.

Сценарии: Открыта по старой ссылке, отменена салоном, перенесена во время просмотра; товар к визиту распродан; количество меняют очень быстро. [факт] Клиент изменил пожелания, не нажал «Сохранить» и ушёл с экрана: ответы молча теряются. Не терять их.

### B07 — лист ожидания (`mobile-client`)

Ветка `codex/b07-client-bugs`. Файлы (от `apps/mobile-client/src/`): `screens/WaitlistPanel.tsx`, `screens/WaitlistOfferCard.tsx`, `screens/waitlistWords.ts`, `screens/waitlistOfferWords.ts`, `waitlist.ts`, `waitlistOffer.ts`.

Сценарии: Предложение времени истекло на экране, место занял другой, клиент уже записан, два предложения сразу.

### B08 — Market: каталог и товар (`mobile-client`)

Ветка `codex/b08-client-bugs`. Файлы (от `apps/mobile-client/src/`): `screens/ShopScreen.tsx`, `screens/MarketFilters.tsx`, `screens/market/MarketCatalog.tsx`, `screens/market/MarketProduct.tsx`, `screens/market/MarketCard.tsx`, `screens/market/ProductCard.tsx`, `screens/market/Variants.tsx`, `screens/market/FilterScreen.tsx`, `screens/market/PriceRange.tsx`, `screens/market/OldPrice.tsx`, `screens/market/catalog.ts`, `screens/market/useSavedProducts.ts`.

Сценарии: Фильтры и поиск вместе, быстрая прокрутка, товар исчез из продажи, другой вариант, другая страна, возврат назад на то же место.

### B09 — корзина и самовывоз (`mobile-client`)

Ветка `codex/b09-client-bugs`. Файлы (от `apps/mobile-client/src/`): `screens/CartPickup.tsx`, `screens/PickupTime.tsx`, `screens/MarketAddress.tsx`, `screens/pickupOrder.ts`, `screens/pickupWords.ts`, `screens/market/BasketParts.tsx`, `screens/market/OrderSummary.tsx`, `screens/market/basketStock.ts`, `screens/market/marketStock.ts`, `screens/market/sharedBasket.ts`, `screens/market/useBasketStock.ts`, `screens/market/useMarketStock.ts`, `screens/market/useSharedBasket.ts`, `screens/market/addressRead.ts`.

Сценарии: Корзина из 1, 2 и 5 салонов, цена или остаток изменились, один салон закрыт в выбранное время, ответ на заказ потерялся: второго заказа быть не должно. Вид одобрен владельцем, не менять.

### B10 — заказы клиента (`mobile-client`)

Ветка `codex/b10-client-bugs`. Файлы (от `apps/mobile-client/src/`): `screens/MarketOrders.tsx`, `screens/ShippingOrders.tsx`, `screens/orderWords.ts`, `screens/marketWords.ts`, `clientMarket.ts`, `shippingFields.ts`.

Сценарии: Заказ из нескольких салонов, часть отменена, статус поменялся на экране, код для выдачи без сети.

### B11 — профиль и вход (`mobile-client`)

Ветка `codex/b11-client-bugs`. Файлы (от `apps/mobile-client/src/`): `screens/ProfileSettings.tsx`, `screens/ProfileEmpty.tsx`, `screens/profile/`, `screens/SignInScreen.tsx`, `myData.ts`, `phone.ts`, `LanguageRow.tsx`.

Сценарии: Неверный и просроченный код, другой человек вошёл на том же телефоне (не должны остаться чужие данные), смена языка, удаление и выгрузка данных.

### B12 — бонусы, сертификаты, избранное (`mobile-client`)

Ветка `codex/b12-client-bugs`. Файлы (от `apps/mobile-client/src/`): `screens/BonusesView.tsx`, `screens/VoucherCheck.tsx`, `screens/FavoritesView.tsx`, `TierBadge.tsx`, `bonus.ts`, `favorite.ts`.

Сценарии: Уровни на границе суммы, сгоревшие баллы, истёкший и чужой сертификат, избранный салон закрылся.

### B13 — основа приложения клиента (`mobile-client`)

Ветка `codex/b13-client-bugs`. Файлы (от `apps/mobile-client/src/`): `App.tsx`, `ClientTabPager.tsx`, `KeyboardSafe.tsx`, `TabBar.tsx`, `push.ts`, `storage.ts`, `withNetworkTimeout.ts`, `errors.ts`, `format.ts`, `plural.ts`, `screens/PushVisit.tsx`.

Сценарии: Возврат из фона через час, уведомление при закрытом приложении, без сети, истёкший вход на каждой вкладке, клавиатура не закрывает поле и кнопку, кнопка «Назад» Android.

### B14 — календарь салона (`mobile-business`)

Ветка `codex/b14-salon-bugs`. Файлы (от `apps/mobile-business/src/`): `screens/DayScreen.tsx`, `screens/DayOverview.tsx`, `screens/WeekScreen.tsx`, `screens/CalendarHeader.tsx`, `screens/LoadGrid.tsx`, `CalendarGrid.tsx`, `CalendarGesture.tsx`, `CalendarColumnHeader.tsx`, `CalendarNowLine.tsx`, `calendarTouch.ts`, `calendarVisit.ts`, `calendarLoad.ts`, `week.ts`, `day.ts`, `dayPlan.ts`.

Сценарии: Перенос пальцем при прокрутке и обновлении, два администратора двигают одну запись, накладки, визит через полночь, 1 и 12 мастеров, смена часов.

### B15 — новая запись и перерыв (`mobile-business`)

Ветка `codex/b15-salon-bugs`. Файлы (от `apps/mobile-business/src/`): `screens/NewVisitScreen.tsx`, `screens/BlockScreen.tsx`, `newVisit.ts`, `blocks.ts`, `outsideHours.ts`, `CalendarTimePicker.tsx`.

Сценарии: Запись за 20 секунд: новый и постоянный клиент, вне графика, занятое время, двойное нажатие, потеря сети после отправки.

### B16 — карточка визита и расчёт (`mobile-business`)

Ветка `codex/b16-salon-bugs`. Файлы (от `apps/mobile-business/src/`): `screens/VisitScreen.tsx`, `screens/VisitCheckout.tsx`, `screens/VisitCouponsSection.tsx`, `screens/VisitVoucherSection.tsx`, `screens/VisitActionLayout.tsx`, `screens/PaymentMethodPicker.tsx`, `checkout.ts`, `payment.ts`, `tip.ts`, `visitCoupons.ts`.

Сценарии: Смешанная оплата, чаевые, скидка больше суммы, сертификат на часть, сумма с запятой и точкой, расчёт с двух телефонов: деньги сходятся до гроша и не записываются дважды. [факт] На оплаченном визите «Не пришёл» и «Отменить оплату» срабатывают одним нажатием без вопроса, а «Не пришёл» отменяет оплату, чаевые и бонусы (`VisitScreen.tsx`, около строк 509–519 и 745–751). Перед обоими спросить и назвать, что будет отменено; остальной вид не менять.

### B17 — клиенты (`mobile-business`)

Ветка `codex/b17-salon-bugs`. Файлы (от `apps/mobile-business/src/`): `screens/ClientsScreen.tsx`, `screens/ClientScreen.tsx`, `screens/ClientFiltersSheet.tsx`, `screens/ClientContactsFields.tsx`, `screens/ClientsNowCard.tsx`, `screens/ClientBonusSection.tsx`, `screens/HistoryScreen.tsx`, `clients.ts`, `clientContacts.ts`, `clientBonus.ts`, `clientPrivacy.ts`, `history.ts`, `phone.ts`.

Сценарии: Поиск по части имени и телефона, 5 000 клиентов, два одинаковых имени, стирание данных, сотрудник без права видеть телефоны.

### B18 — сообщения и уведомления (`mobile-business`)

Ветка `codex/b18-salon-bugs`. Файлы (от `apps/mobile-business/src/`): `screens/MessagesScreen.tsx`, `screens/NotificationsScreen.tsx`, `screens/NoticeCard.tsx`, `screens/NoticeDayScreen.tsx`, `screens/StaffAlertSettingsSection.tsx`, `screens/WaitlistSection.tsx`, `messages.ts`, `notifications.ts`, `waitlist.ts`.

Сценарии: Счётчик непрочитанных, переход к удалённому визиту или заказу, сообщения выключены, несколько салонов у одного владельца.

### B19 — товары и загрузка (`mobile-business`)

Ветка `codex/b19-salon-bugs`. Файлы (от `apps/mobile-business/src/`): `screens/ProductForm.tsx`, `screens/ProductImportScreen.tsx`, `screens/ProductListSection.tsx`, `screens/ProductPickerSheet.tsx`, `screens/ProductVisibility.tsx`, `screens/BaseStatusCard.tsx`, `screens/productFormModel.ts`, `barcode.ts`, `productImport.ts`, `stock.ts`.

Сценарии: Товар без цены, без фото, с одинаковым штрихкодом, 1 000 товаров, выход с несохранёнными изменениями, загрузка прервалась.

### B20 — заказы магазина в салоне (`mobile-business`)

Ветка `codex/b20-salon-bugs`. Файлы (от `apps/mobile-business/src/`): `screens/ShopOrdersScreen.tsx`, `screens/OrderCard.tsx`, `screens/OrderSheet.tsx`, `screens/PickupSearch.tsx`, `screens/ShippingOrderRow.tsx`, `orderSales.ts`, `pickupCode.ts`, `shipping.ts`.

Сценарии: Выдача по коду, чужой код, заказ отменён клиентом во время выдачи, двойное нажатие «Выдать», заказ из двух салонов.

### B21 — настройки магазина и остатки (`mobile-business`)

Ветка `codex/b21-salon-bugs`. Файлы (от `apps/mobile-business/src/`): `screens/ShopSettingsScreen.tsx`, `screens/ShopPolicyRows.tsx`, `screens/SellerProfileCard.tsx`, `screens/ShippingSettingsCard.tsx`, `screens/DeliveryCard.tsx`, `screens/DeliverySupplierPicker.tsx`, `screens/ShopStockPanel.tsx`, `screens/StocktakeCard.tsx`, `screens/MyShopScreen.tsx`.

Сценарии: Пересчёт склада во время продажи, приёмка дробного и нулевого количества, сохранение без сети, два сотрудника меняют одно.

### B22 — лояльность, акции, сертификаты (`mobile-business`)

Ветка `codex/b22-salon-bugs`. Файлы (от `apps/mobile-business/src/`): `screens/LoyaltyScreen.tsx`, `screens/BonusRulesSection.tsx`, `screens/EarnRulesSection.tsx`, `screens/TiersSection.tsx`, `screens/LoyaltySpendSheet.tsx`, `screens/PromoCodesScreen.tsx`, `screens/HappyHoursScreen.tsx`, `screens/VouchersScreen.tsx`, `promoCodes.ts`, `happyHours.ts`, `vouchers.ts`, `tiers.ts`.

Сценарии: Даты начала и конца, последний день акции, 0 % и 100 %, акция на снятую услугу, исчерпанный код, понятные подписи вместо технических.

### B23 — услуги, график, профиль салона (`mobile-business`)

Ветка `codex/b23-salon-bugs`. Файлы (от `apps/mobile-business/src/`): `screens/ServicesScreen.tsx`, `screens/ScheduleScreen.tsx`, `screens/TeamHoursScreen.tsx`, `screens/ProfileScreen.tsx`, `screens/ProfilePhotos.tsx`, `screens/ReviewsScreen.tsx`, `screens/BookingLinkScreen.tsx`, `services.ts`, `hours.ts`, `reviews.ts`, `salon.ts`.

Сценарии: Смена через полночь, отпуск поверх записей, услуга без цены, удаление категории с услугами, ответ на отзыв потерял сеть.

### B24 — вход, права, основа приложения салона (`mobile-business`)

Ветка `codex/b24-salon-bugs`. Файлы (от `apps/mobile-business/src/`): `App.tsx`, `BusinessTabPager.tsx`, `OfflineBanner.tsx`, `screens/SignInScreen.tsx`, `screens/SalonsScreen.tsx`, `screens/NewSalonScreen.tsx`, `screens/SetupCard.tsx`, `screens/PermissionsScreen.tsx`, `screens/permissionDifferences.ts`, `rights.ts`, `storage.ts`, `network.ts`, `errors.ts`, `formDrafts.tsx`.

Сценарии: [факт] Владелец поменял права сотрудника, а у сотрудника они действуют только после перезапуска приложения. Обновлять права при возврате из фона и после отказа сервера 403. Ещё: смена салона не показывает данные прежнего, язык телефона не польский, истёкший вход.
