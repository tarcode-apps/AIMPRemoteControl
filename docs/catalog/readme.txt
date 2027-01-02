AIMP Remote Control {VERSION}
Удалённое управление AIMP по локальной сети
Remote control of AIMP over the local network

https://github.com/tarcode-apps/AIMPRemoteControl
(c) Artem Tarasov. MIT License. См. LICENSE.txt / see LICENSE.txt

Плагин не связан с авторами AIMP и авторами старого приложения.
Not affiliated with the authors of AIMP or of the old app.


================================================================================
РУССКИЙ
================================================================================

ОПИСАНИЕ

  Удалённое управление AIMP по локальной сети: из браузера на любом
  устройстве или из приложения для Android. Для сборок плеера под Windows
  и Linux.

  Требуется AIMP 5.00 или новее. Система: Windows 10 или новее либо Linux
  с glibc 2.38 или новее (Ubuntu 24.04, Debian 13, Fedora 39 и новее).

  Возможности: плейлисты с группами, обложками и рейтингами, поиск по
  плейлисту или по всем плейлистам, сортировка, перестановка и удаление
  треков, воспроизведение, синхронизированные тексты песен, сведения
  о треке, запись радио, очередь, таймер сна, звуковые эффекты
  и 20-полосный эквалайзер с пресетами, избранное, добавление файлов
  с компьютера и интернет-потоков, загрузка файлов и папок, скачивание
  треков, индивидуальные настройки плейлистов.

ПРИЛОЖЕНИЕ ДЛЯ ANDROID

  Само находит плеер в сети, показывает текущий трек в уведомлении,
  меняет громкость плеера кнопками телефона, по желанию приглушает его
  или ставит на паузу во время звонка. Требуются Android 8 или новее
  и Android System WebView 111 или новее. Скачать:
  https://github.com/tarcode-apps/AIMPRemoteControl/releases?q=android-v

  Старое приложение "AIMP Remote Control" больше не поддерживается
  и удалено из Google Play, но его последняя версия, 2.0.31, работает
  с плагином. После новой установки плагина разрешите его на вкладке
  "Старое приложение".

УСТАНОВКА

  Откройте aimp_remote_control.aimppack плеером: двойной клик или
  перетащите файл на окно AIMP. Если по двойному клику файл не
  открывается, откройте Настройки -> Плагины и нажмите "установить".

  Затем включите плагин там же, в Настройки -> Плагины.

НАСТРОЙКА

  Настройки -> Плагины -> Удалённое управление:

  Вкладка "Доступ":
  - "Подключение" - имя плеера в браузере и приложении (по умолчанию
    имя компьютера) и адреса, на которых работает сервер. Откройте один
    из них в браузере (http://<адрес>:3333/) или введите в приложении.
    Снимите галочку с интерфейса, чтобы не слушать на нём. Адрес, порт
    которого занят другой программой, отмечен.
  - "Режим доступа" - с подтверждением: плеером управляют только
    разрешённые вами устройства; или открытый: управляет любое
    устройство сети. После новой установки - с подтверждением.
  - "Разрешения по умолчанию" - что позволено устройствам без
    собственных разрешений помимо воспроизведения. По умолчанию
    включено только скачивание треков.

  Вкладка "Устройства" - запросы на подключение и подключённые
  устройства: разрешить доступ, изменить разрешения, отозвать доступ.

  Вкладка "Обновления" - проверка новых версий плагина раз в день.

  Вкладка "Старое приложение" - доступ старого приложения и его пароль.

  Данные в сети не шифруются.

  Порты: TCP 3333 (управление), UDP 3332 (поиск плеера старым
  приложением). Разрешите AIMP принимать подключения по ним
  в брандмауэре.

ОБНОВЛЕНИЕ С ВЕРСИИ 2.0

  Если была включена авторизация, плеер переходит на доступ
  с подтверждением: пароль остаётся только для старого приложения,
  а каждый браузер один раз запрашивает доступ.

УДАЛЕНИЕ

  Закройте AIMP и удалите папку aimp_remote_control из папки Plugins.


================================================================================
ENGLISH
================================================================================

DESCRIPTION

  Remote control of AIMP over the local network: from a browser on any
  device or from the Android app. For the Windows and the Linux builds
  of the player.

  AIMP 5.00 or later is required. The system: Windows 10 or later, or Linux
  with glibc 2.38 or later (Ubuntu 24.04, Debian 13, Fedora 39 and newer).

  Features: playlists with groups, covers and ratings, search in one
  playlist or in all, sorting, reordering and removing tracks, playback,
  synced lyrics, track information, radio capture, queue, sleep timer,
  sound effects and the 20-band equalizer with presets, favorites, adding
  files of the computer and internet streams, uploading files and
  folders, downloading tracks, personal settings of playlists.

THE ANDROID APP

  Finds the player in the network by itself, shows the playing track in
  a notification, sets the player's volume with the phone's buttons and,
  if you choose so, lowers it or pauses during a call. Requires Android
  8 or later with Android System WebView 111 or later. Download:
  https://github.com/tarcode-apps/AIMPRemoteControl/releases?q=android-v

  The old "AIMP Remote Control" app is no longer maintained and is gone
  from Google Play, but its last version, 2.0.31, works with the plugin.
  After a new installation of the plugin allow it on the "Old app" tab.

INSTALLATION

  Open aimp_remote_control.aimppack with AIMP: double-click it or drop it
  onto the player window. If double-clicking does nothing, open
  Options -> Plugins and click "install".

  Then enable the plugin there, in Options -> Plugins.

SETUP

  Options -> Plugins -> Remote Control:

  The tab "Access":
  - "Connection" - the player's name in a browser and the app (the
    computer's name by default) and the addresses the server listens
    on. Open one of them in a browser (http://<address>:3333/) or enter
    it in the app. Untick an interface to stop listening on it. An
    address whose port another program has taken is marked.
  - "Access mode" - with approval: only the devices you allowed control
    the player; or open: any device in the network does. A new
    installation starts with approval.
  - "Default permissions" - what the devices without permissions of
    their own may do beyond playback. Only downloading tracks is on by
    default.

  The tab "Devices" - the requests to connect and the connected devices:
  allow access, change permissions, revoke access.

  The tab "Updates" - the check for new versions of the plugin, once a
  day.

  The tab "Old app" - the access of the old app and its password.

  The traffic in the network is not encrypted.

  Ports: TCP 3333 (control), UDP 3332 (discovery for the old app). Make
  sure the firewall lets AIMP accept connections on them.

UPDATING FROM VERSION 2.0

  A player that had authentication on switches to access with approval:
  the password is left to the old app alone, and each browser requests
  access once.

UNINSTALL

  Close AIMP and delete the aimp_remote_control folder from Plugins.
