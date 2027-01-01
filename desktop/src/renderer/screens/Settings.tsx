import { Activity, AlertTriangle, Bell, Cable, Copy, FileArchive, FolderOpen, Gauge, Info, ListOrdered, MoreHorizontal, Network, Plug, RefreshCw, Shield, SlidersHorizontal, Trash2, Upload, Unlink } from "lucide-react";
import { useEffect, useState } from "react";
import { BRAND } from "@shared/brand";
import { formatBytes, formatDateTime, formatLatency, formatNumber } from "@shared/format";
import { namesSummary, proxyUsers, usedProxyCount } from "@shared/proxyShare";
import { isDirectProxy } from "@shared/directConnection";
import { proxyEntryWhere, type ProxyImportResult } from "@shared/proxyParse";
import type { Proxy, Settings as SettingsT } from "@shared/types";
import type { SecretStore } from "@shared/platform";
import { Avatar } from "../components/Avatar";
import { Band } from "../components/EmployeeBits";
import { Confirm, Menu } from "../components/Overlay";
import { Button, Empty, IconButton, Pill, SectionTitle, Segmented, Spinner, Stepper, Switch, TextInput } from "../components/ui";
import { act, call } from "../lib/api";
import { IS_LINUX, IS_MAC, IS_WINDOWS } from "../lib/platform";
import { navigate, useRoute } from "../lib/router";
import { pushToast, useUi } from "../lib/store";
import { cx } from "../lib/ui";
import { ApiSettings } from "./SettingsApi";
import { UpdateCard, useUpdateDot } from "./SettingsUpdate";
import { RunSettings } from "./Execution";
import { LanguageSwitch } from "../components/LanguageSwitch";
import { refreshVpnStatus, useVpnStatus } from "../components/VpnStatus";
import { ActivityLog } from "./ActivityLog";
import { MakerCard } from "../components/MakerCredit";
import { getLocale, t } from "@shared/i18n";
import { CREDITS, pick } from "@content/index";

// S08 proxy pool · S09 other settings (general, queue, notifications, security, diagnostics, about).

const TABS = [
  { key: "general", label: "Chung", icon: SlidersHorizontal },
  { key: "proxy", label: "VPN", icon: Network },
  { key: "run", label: "Chạy việc", icon: Cable },
  { key: "queue", label: "Hàng chờ", icon: ListOrdered },
  { key: "notifications", label: "Thông báo", icon: Bell },
  { key: "api", label: "API & agent", icon: Plug },
  { key: "security", label: "Bảo mật", icon: Shield },
  { key: "diagnostics", label: "Chẩn đoán", icon: Gauge },
  { key: "activity", label: "Nhật ký hoạt động", icon: Activity },
  { key: "about", label: "Giới thiệu", icon: Info },
];

async function setSetting<K extends keyof SettingsT>(key: K, value: SettingsT[K]) {
  await act("settings.set", { key, value });
}

export function Settings() {
  const r = useRoute();
  const tab = r.name === "settings" ? r.tab : "general";
  const updateDot = useUpdateDot();
  return (
    <div className="flex h-full flex-col px-8 pt-6">
      <SectionTitle>{t("Cài đặt")}</SectionTitle>
      <div className="mt-5 flex min-h-0 flex-1 gap-6 pb-5">
        <nav aria-label={t("Mục cài đặt")} className="w-[200px] shrink-0">
          <ul className="flex flex-col gap-1">
            {TABS.map((item) => (
              <li key={item.key}>
                <button type="button" aria-current={tab === item.key ? "page" : undefined} onClick={() => navigate(`/settings/${item.key}`)} className={cx("flex h-10 w-full items-center gap-2.5 rounded-[12px] px-3 text-base", tab === item.key ? "bg-surface font-semibold text-ink shadow-sm" : "text-ink-2 hover:bg-surface/60 hover:text-ink")}>
                  <item.icon className="size-4" aria-hidden />
                  <span className="flex-1 text-left">{t(item.label)}</span>
                  {item.key === "about" && updateDot && <span className="size-2 rounded-full bg-accent" aria-label={t("Có bản mới")} />}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="scroll-area min-w-0 flex-1">
          {tab === "proxy" ? <ProxySettings /> : tab === "run" ? <RunSettings /> : tab === "queue" ? <QueueSettings /> : tab === "notifications" ? <NotifySettings /> : tab === "api" ? <ApiSettings /> : tab === "security" ? <SecuritySettings /> : tab === "diagnostics" ? <Diagnostics /> : tab === "activity" ? <ActivityLog /> : tab === "about" ? <About /> : <General />}
        </div>
      </div>
    </div>
  );
}

function Card({ title, children, sub }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="glass-card mb-4 rounded-lg p-5">
      <h2 className="text-md font-semibold text-ink">{title}</h2>
      {sub && <p className="mt-1 text-sm text-ink-2">{sub}</p>}
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="min-w-0 flex-1">
        <div className="text-base text-ink">{label}</div>
        {hint && <div className="text-sm text-ink-2">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function General() {
  const s = useUi((x) => x.snap?.settings);
  const engine = useUi((x) => x.snap?.engine);
  if (!s || !engine) return null;
  // R21: three choices. Until the user picks one, the machine default is shown as the selected choice.
  const machineDefault = engine.gpuCompositing ? "full" : "light";
  const chosen = s.displayMode === "auto" ? machineDefault : s.displayMode;
  const label = { full: t("Kính đầy đủ"), light: t("Kính nhẹ"), solid: t("Nền đặc") } as const;
  const autoNote = engine.gpuCompositing
    ? t("Đang theo mặc định của máy: có GPU tăng tốc nên dùng Kính đầy đủ.")
    : t("Đang theo mặc định của máy: không có GPU tăng tốc (như máy chủ ảo) nên dùng Kính nhẹ để cuộn mượt.");
  const effective = !engine.osTransparency ? t("Nền đặc (Windows đang tắt hiệu ứng trong suốt)") : label[chosen];
  return (
    <>
      <Card title={t("Ngôn ngữ")} sub={t("Đổi là có hiệu lực ngay trên mọi màn, thông báo và menu khay; lưu cho lần mở sau.")}>
        <LanguageSwitch origin="settings" size="md" />
      </Card>
      <Card title={t("Thư viện")} sub={t("Ảnh và video tải về được lưu thẳng vào thư mục này, chia theo tháng và theo lô.")}>
        <div className="flex flex-wrap items-center gap-3">
          <code className="min-w-0 flex-1 truncate rounded-[10px] bg-ink/5 px-3 py-2 font-mono text-xs text-ink" data-selectable title={s.libraryDir}>
            {s.libraryDir}
          </code>
          <Button size="sm" icon={<FolderOpen className="size-4" />} onClick={() => void act("settings.pickLibraryDir", {}, t("Đã đổi thư mục thư viện"))}>
            {t("Đổi thư mục")}
          </Button>
        </div>
        <p className="text-sm text-ink-2">{t("Đổi thư mục chỉ áp dụng cho tệp mới; tệp cũ giữ nguyên chỗ. Còn trống {diskFreeBytes}.", { diskFreeBytes: formatBytes(engine.diskFreeBytes ?? 0) })}</p>
      </Card>
      <Card title={t("Hiển thị")} sub={t("Đang dùng: {effective}", { effective })}>
        <Row label={t("Giao diện màu")} hint={t("Tối Succubus là mặc định; Theo Windows đổi theo chế độ sáng/tối của Windows.")}>
          <Segmented
            label={t("Giao diện màu")}
            value={s.theme}
            onChange={(v) => void setSetting("theme", v)}
            options={[
              { value: "succubus", label: t("Tối Succubus") },
              { value: "black", label: t("Đen toàn bộ") },
              { value: "light", label: t("Sáng") },
              { value: "system", label: t("Theo Windows") },
            ]}
          />
        </Row>
        <Segmented
          label={t("Chế độ kính")}
          value={chosen}
          onChange={(v) => void setSetting("displayMode", v)}
          options={[
            { value: "full", label: label.full },
            { value: "light", label: label.light },
            { value: "solid", label: label.solid },
          ]}
        />
        <p className="text-sm text-ink-2">
          {!IS_WINDOWS
            ? t("{value} Máy bật “Giảm chuyển động” thì avatar đứng yên.", { value: s.displayMode === "auto" ? autoNote : t("Lựa chọn này được giữ cho các lần mở sau.") })
            : t("{value} Windows bật “Giảm chuyển động” thì avatar đứng yên.", { value: s.displayMode === "auto" ? autoNote : t("Windows tắt “Hiệu ứng trong suốt” thì luôn dùng Nền đặc; bật lại sẽ về lựa chọn này.") })}
        </p>
      </Card>
      <Card title={t("Khởi động")}>
        <Row
          label={IS_WINDOWS ? t("Tự mở MuseMulti khi đăng nhập Windows, thu nhỏ xuống khay") : t("Mở MuseMulti khi đăng nhập máy")}
          hint={IS_LINUX ? t("Mở ẩn cửa sổ và tiếp tục hàng chờ. Màn hình không có khay hệ thống thì chạy lại muse4ai để hiện cửa sổ.") : IS_MAC ? t("Mở khi anh đăng nhập máy và tiếp tục hàng chờ. Chưa được kiểm trên máy Mac.") : t("Mở thu nhỏ dưới khay, tiếp tục hàng chờ.")}
        >
          <Switch label={IS_WINDOWS ? t("Tự mở khi đăng nhập Windows, thu nhỏ xuống khay") : t("Mở khi đăng nhập máy")} checked={s.launchAtLogin} onChange={(v) => void setSetting("launchAtLogin", v)} />
        </Row>
        <Row label={t("Đóng hoặc thu nhỏ cửa sổ thì nép vào khay")} hint={t("MuseMulti, đường hầm và VPN vẫn chạy dưới khay. Nhấn biểu tượng khay để mở lại; thoát hẳn từ menu khay.")}>
          <Switch label={t("Nép vào khay khi đóng cửa sổ")} checked={s.closeToTray !== false} onChange={(v) => void setSetting("closeToTray", v)} />
        </Row>
      </Card>
    </>
  );
}

function QueueSettings() {
  const s = useUi((x) => x.snap?.settings);
  if (!s) return null;
  return (
    <Card title={t("Hàng chờ")} sub={t("Số việc chạy cùng lúc nằm ở Cài đặt › Chạy việc và trong thẻ từng tài khoản.")}>
      <Row label={t("Số việc cùng lúc")} hint={t("Mỗi tài khoản đặt riêng (1–20); trần toàn app 1–100")}>
        <Button size="sm" onClick={() => navigate("/settings/run")}>
          {t("Mở Chạy việc")}
        </Button>
      </Row>
      <Row label={t("Tự thử lại khi lỗi trước lúc gửi")} hint={t("Chỉ thử lại khi chắc chắn Muse chưa nhận lượt — không bao giờ gửi lại mù sau khi đã gửi.")}>
        <Segmented label={t("Số lần thử lại")} value={String(s.preSubmitRetries)} onChange={(v) => void setSetting("preSubmitRetries", Number(v))} options={[{ value: "0", label: t("Không") }, { value: "1", label: t("1 lần") }, { value: "2", label: t("2 lần") }]} />
      </Row>
      <OverloadNumber
        label={t("Thử lại khi Muse quá tải (model_overloaded)")}
        hint={t("Số lần tự giao lại việc mới khi Muse báo quá tải. 0 là tắt.")}
        keyName="overloadRetryMax"
        value={s.overloadRetryMax}
        min={0}
        max={50}
        suffix={t("lần")}
      />
      <OverloadNumber
        label={t("Chờ giữa hai lần thử lại khi quá tải")}
        hint={t("Khoảng nghỉ trước mỗi lần thử lại vì quá tải.")}
        keyName="overloadRetryDelaySec"
        value={s.overloadRetryDelaySec}
        min={10}
        max={3600}
        step={10}
        suffix={t("giây")}
      />
    </Card>
  );
}

function NotifySettings() {
  const s = useUi((x) => x.snap?.settings);
  if (!s) return null;
  return (
    <Card title={IS_WINDOWS ? t("Thông báo Windows") : t("Thông báo của máy")} sub={t("Lô xong, tài khoản cần đăng nhập lại hoặc xác minh, lượt cần anh xem, ổ đĩa sắp đầy.")}>
      <Row label={IS_WINDOWS ? t("Hiện thông báo Windows") : t("Hiện thông báo của máy")} hint={t("Khi tắt, thông báo vẫn hiện trong app.")}>
        <Switch label={IS_WINDOWS ? t("Thông báo Windows") : t("Thông báo của máy")} checked={s.notifications} onChange={(v) => void setSetting("notifications", v)} />
      </Row>
    </Card>
  );
}

const KEY_STORE_NAME: Record<string, string> = { gnome_libsecret: "GNOME Keyring", kwallet: "KWallet", kwallet5: "KWallet", kwallet6: "KWallet", keychain: "Keychain" };

/** One line for the list: what protects the saved secrets on this machine. */
function secretLine(store: SecretStore | undefined): string {
  if (IS_WINDOWS) return t("Mật khẩu proxy được mã hoá bằng Windows (DPAPI), chỉ tài khoản Windows này đọc được.");
  if (store?.level === "os") return t("Mật khẩu proxy, token đường hầm và khoá ký được mã hoá bằng kho khoá của máy ({backend}); chỉ tài khoản máy này mở được.", { backend: KEY_STORE_NAME[store.backend] ?? store.backend });
  return t("Mật khẩu proxy, token đường hầm và khoá ký được lưu không mã hoá vì máy không có kho khoá; tệp chỉ tài khoản máy này đọc được.");
}

/** AC-LNX-03: said plainly when this machine cannot encrypt secrets, or cannot open the ones it saved. */
function SecretStoreNotice({ store }: { store: SecretStore | undefined }) {
  if (!store || (store.level === "os" && !store.unreadable)) return null;
  return (
    <div className="mb-4 flex flex-col gap-3" data-testid="secret-store-notice">
      {store.level === "plain" && (
        <Band tone="attention" icon={<AlertTriangle className="size-4 text-attention-ink" aria-hidden />}>
          <span className="font-semibold">{t("Máy này không có kho khoá nên bí mật được lưu không mã hoá.")}</span>{" "}
          {t("Mật khẩu proxy, token đường hầm và khoá ký nằm trong một tệp chỉ tài khoản máy này đọc được. Cài và mở khoá GNOME Keyring hoặc KWallet rồi mở lại MuseMulti: app tự mã hoá những gì đã lưu.")}
        </Band>
      )}
      {store.unreadable > 0 && (
        <Band tone="danger" icon={<AlertTriangle className="size-4 text-danger-ink" aria-hidden />}>
          {t("Có {n} bí mật đã lưu không mở được trong phiên này: kho khoá của máy đang khoá, hoặc không phải kho đã dùng lúc lưu. App giữ nguyên chúng, không ghi đè. Mở khoá kho khoá rồi mở lại MuseMulti; nếu không còn mở được thì nhập lại proxy và token đường hầm.", { n: store.unreadable })}
        </Band>
      )}
    </div>
  );
}

function SecuritySettings() {
  const store = useUi((x) => x.snap?.engine?.secretStore);
  return (
    <>
      <SecretStoreNotice store={store} />
      <Card title={t("Dữ liệu nằm trên máy này")} sub={t("Không có máy chủ hay tài khoản MuseMulti nào cả.")}>
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-2">
          <li>{secretLine(store)}</li>
          <li>{t("Phiên đăng nhập Muse nằm trong hồ sơ trình duyệt riêng của từng tài khoản; em không lưu mật khẩu hay mã xác nhận.")}</li>
          <li>{t("Mỗi tài khoản luôn đi qua proxy của nó. Proxy lỗi thì tài khoản dừng, không bao giờ tự đi mạng trực tiếp.")}</li>
          <li>{t("Nhật ký và gói chẩn đoán đã che IP, email, mật khẩu và cookie.")}</li>
          <li>{t("Khoá API cho agent chỉ được lưu dạng băm (không xem lại được) và thu hồi có hiệu lực ngay ở lần gọi kế tiếp.")}</li>
          <li>{t("Khi chia sẻ API qua Cloudflare, lời gọi và tệp tải về đi qua máy chủ Cloudflare; tắt API là dừng chia sẻ.")}</li>
        </ul>
        <div>
          <Button size="sm" icon={<FolderOpen className="size-4" />} onClick={() => void act("settings.openDataDir")}>
            {t("Mở thư mục dữ liệu")}
          </Button>
        </div>
      </Card>
      <BackupCard />
      <Card title={t("Lưu ý khi dùng Muse qua app")}>
        <p className="text-sm leading-relaxed text-ink-2">{t("MuseMulti điều khiển trang web Muse thay anh — đây không phải cách kết nối chính thức. Muse có thể giới hạn hoặc khoá tài khoản; em dừng ngay khi gặp hạn mức, yêu cầu xác minh hoặc vùng không hỗ trợ và không tìm cách vượt. Nên dùng tài khoản phụ.")}</p>
      </Card>
    </>
  );
}

function Diagnostics() {
  const engine = useUi((x) => x.snap?.engine);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Card title={t("Gói chẩn đoán")} sub={t("Gồm nhật ký gần đây và tình trạng tài khoản/proxy, đã che thông tin nhạy cảm. Gửi cho người hỗ trợ khi cần.")}>
        <div>
          <Button
            icon={<FileArchive className="size-4" />}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              const r = await act<{ path: string; bytes: number } | null>("diagnostics.export");
              setBusy(false);
              if (r) pushToast({ tone: "ok", title: t("Đã xuất gói chẩn đoán"), body: `${r.path} · ${formatBytes(r.bytes)}` }, 6000);
            }}
          >
            {t("Xuất gói chẩn đoán (.zip)")}
          </Button>
        </div>
      </Card>
      {engine && (
        <Card title={t("Tình trạng bộ máy")}>
          <dl className="grid grid-cols-[200px_1fr] gap-y-2 text-sm">
            <dt className="text-ink-2">{t("Phiên bản")}</dt>
            <dd className="font-mono text-xs leading-5 text-ink">{engine.version}</dd>
            <dt className="text-ink-2">{t("Tăng tốc đồ hoạ")}</dt>
            <dd className="text-ink">{engine.gpuCompositing ? t("Có") : t("Không (dùng Kính nhẹ)")}</dd>
            <dt className="text-ink-2">{t("Hiệu ứng trong suốt")}</dt>
            <dd className="text-ink">{engine.osTransparency ? t("Bật") : t("Tắt")}</dd>
            <dt className="text-ink-2">{t("Ổ đĩa thư viện")}</dt>
            <dd className="text-ink">{engine.diskFreeBytes !== null ? t("Còn {diskFreeBytes}", { diskFreeBytes: formatBytes(engine.diskFreeBytes) }) : t("Không đọc được")}</dd>
            <dt className="text-ink-2">{t("Muse đổi giao diện")}</dt>
            <dd className="text-ink">{engine.uiChangedKinds.length ? engine.uiChangedKinds.join(", ") : t("Không")}</dd>
          </dl>
        </Card>
      )}
    </>
  );
}

/** Linux has no installer that swaps the app in place: a new archive is extracted beside the old one and registered. */
/** The macOS build is installed by its own script: the same three steps bring a new build in, data untouched. */
function MacManualUpdate() {
  return (
    <details className="group border-t border-line pt-4">
      <summary className="cursor-pointer select-none text-base text-ink marker:text-ink-3">{t("Cập nhật bản macOS (zip)")}</summary>
      <div className="mt-3 flex flex-col gap-3">
        <p className="text-sm leading-relaxed text-ink-2">{t("Bản macOS chưa tự cài bản mới: tải gói zip mới rồi chạy lại tệp cài. Dữ liệu, tài khoản và thư viện nằm ngoài app nên được giữ nguyên.")}</p>
        <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink-2">
          <li>{t("Tải tệp MuseMulti-…-mac-arm64.zip mới, chạy shasum -a 256 với tệp zip rồi so kết quả với SHA-256 trên trang Tải về. Tệp .sha256 là tuỳ chọn, có trên GitHub Releases.")}</li>
          <li>{t("Giải nén rồi mở “Install MuseMulti.command”: tệp cài yêu cầu MuseMulti đang chạy thoát, chép bản mới vào chỗ bản cũ rồi mở lại.")}</li>
          <li>{t("Nếu macOS chặn tệp cài vì chưa ký số: vào Cài đặt hệ thống › Quyền riêng tư & Bảo mật rồi bấm “Vẫn mở”.")}</li>
        </ol>
      </div>
    </details>
  );
}

function LinuxManualUpdate() {
  const cmd = "tar -xzf MuseMulti-*-linux-x64.tar.gz && cd MuseMulti-*-linux-x64 && ./install.sh";
  return (
    <details className="group border-t border-line pt-4">
      <summary className="cursor-pointer select-none text-base text-ink marker:text-ink-3">{t("Cập nhật bản Linux (tar.gz)")}</summary>
      <div className="mt-3 flex flex-col gap-3">
        <p className="text-sm leading-relaxed text-ink-2">{t("Bản Linux chưa tự cài bản mới: tải gói mới về rồi đăng ký nó thay cho bản cũ. Dữ liệu, tài khoản và thư viện nằm ngoài thư mục app nên được giữ nguyên.")}</p>
        <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink-2">
          <li>{t("Tải tệp MuseMulti-…-linux-x64.tar.gz mới cùng tệp .sha256, rồi kiểm bằng lệnh sha256sum -c với tệp .sha256 đó.")}</li>
          <li>{t("Thoát MuseMulti: chạy ./muse4ai --quit, hoặc chọn Thoát ở biểu tượng khay.")}</li>
          <li>{t("Chạy lệnh dưới trong thư mục chứa tệp vừa tải: gói được giải nén ra thư mục mới, lối tắt trong menu và lệnh muse4ai trỏ sang bản mới.")}</li>
        </ol>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-[10px] bg-ink/5 px-3 py-2 font-mono text-xs text-ink" data-selectable>
            {cmd}
          </code>
          <IconButton
            label={t("Chép lệnh")}
            size="sm"
            onClick={() => {
              void navigator.clipboard.writeText(cmd);
              pushToast({ tone: "ok", title: t("Đã chép lệnh") }, 2500);
            }}
          >
            <Copy className="size-4" />
          </IconButton>
        </div>
      </div>
    </details>
  );
}

function About() {
  const engine = useUi((x) => x.snap?.engine);
  const cmd = `powershell -ExecutionPolicy Bypass -File .\\install.ps1`;
  return (
    <>
      <Card title={BRAND.name} sub={IS_LINUX ? t("Phiên bản {version} · bản Linux thử nghiệm", { version: engine?.version ?? "" }) : IS_MAC ? t("Phiên bản {version} · bản macOS thử nghiệm, chưa ký số", { version: engine?.version ?? "" }) : t("Phiên bản {version} · bản cài thử nghiệm, chưa ký số", { version: engine?.version ?? "" })}>
        <p className="text-sm font-medium text-ink-2">{t("Cầu nối AI agent — dùng được với Muse")}</p>
        <p className="text-xs text-ink-2">{t("MuseMulti phát hành theo giấy phép MIT.")}</p>
        <p className="text-sm leading-relaxed text-ink-2">
          {IS_LINUX
            ? t("Tạo ảnh và video qua Muse trên Linux: nhiều tài khoản, mỗi tài khoản đi qua proxy của nó, hàng chờ bền vững và thư viện trên máy.")
            : IS_MAC
              ? t("Tạo ảnh và video qua Muse trên macOS: nhiều tài khoản, mỗi tài khoản đi qua proxy của nó, hàng chờ bền vững và thư viện trên máy.")
              : t("Tạo ảnh và video qua Muse trên Windows: nhiều tài khoản, mỗi tài khoản đi qua proxy của nó, hàng chờ bền vững và thư viện trên máy.")}
        </p>
      </Card>
      {/* Updates sit right under the version so a waiting update is seen without scrolling. */}
      <UpdateCard>
        {IS_LINUX ? <LinuxManualUpdate /> : IS_MAC ? <MacManualUpdate /> : (
        <details className="group border-t border-line pt-4">
          <summary className="cursor-pointer select-none text-base text-ink marker:text-ink-3">{t("Cài thủ công (EXE hoặc ZIP)")}</summary>
          <div className="mt-3 flex flex-col gap-3">
        <p className="text-sm leading-relaxed text-ink-2">
          {t("Cách dễ nhất: chạy tệp MuseMulti-…-Setup-win-x64.exe mới và chọn English, Tiếng Việt, 简体中文 hoặc 日本語 — bộ cài tự đóng MuseMulti nếu app đang mở. Bộ cài EXE dùng chung trình cài với gói ZIP nên cũng giữ dữ liệu và tự quay lại bản cũ nếu lỗi.")}
        </p>
        <p className="text-sm font-medium text-ink">{t("Hoặc cài từ gói ZIP:")}</p>
        <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink-2">
          <li>{t("Tải tệp MuseMulti-…-win-x64.zip mới và giải nén.")}</li>
          <li>{t("Thoát MuseMulti (chuột phải biểu tượng dưới khay → Thoát).")}</li>
          <li>{t("Mở PowerShell trong thư mục vừa giải nén và chạy lệnh dưới. Trình cài kiểm mã SHA-256 trước khi chép và tự quay lại bản cũ nếu lỗi.")}</li>
        </ol>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-[10px] bg-ink/5 px-3 py-2 font-mono text-xs text-ink" data-selectable>
            {cmd}
          </code>
          <IconButton
            label={t("Chép lệnh")}
            size="sm"
            onClick={() => {
              void navigator.clipboard.writeText(cmd);
              pushToast({ tone: "ok", title: t("Đã chép lệnh") }, 2500);
            }}
          >
            <Copy className="size-4" />
          </IconButton>
        </div>
          </div>
        </details>
        )}
      </UpdateCard>
      <PrivateUpdateCard />
      <MakerCard />
      <Card title={t("Mã nguồn mở và ghi công")} sub={t("Danh sách đọc từ cùng nguồn với trang Mã mở trên website.")}>
        {/* Build 3.0 AC-APP-OSS-01: every credit used in the app, from the shared registry (no second hand-written list). */}
        <ul className="space-y-1.5 text-sm text-ink-2">
          {CREDITS.filter((c) => c.usedIn.includes("app")).map((c) => (
            <li key={c.id}>
              <span className="font-medium text-ink">{c.name}</span> — {pick(c.note, getLocale())} <span className="font-mono text-xs text-ink-3">({c.license})</span>
            </li>
          ))}
        </ul>
        <p className="text-sm text-ink-2">{t("Toàn văn giấy phép MIT của muse2api và VibesAI-api nằm trong thư mục resources của bản cài, và mở được ngay trong Hướng dẫn.")}</p>
        <div>
          <Button size="sm" variant="secondary" onClick={() => navigate("/guide/open-source")}>
            {t("Mở chương Mã mở trong Hướng dẫn")}
          </Button>
        </div>
      </Card>
    </>
  );
}

// ------------------------------------------------------------------------------------------------ S08
// MuseMulti v3: one shared mandatory VPN (embedded WARP) for every account. No per-account proxy, no direct mode.
export function ProxySettings({ compact }: { compact?: boolean }) {
  const s = useUi((x) => x.snap?.settings);
  const vpn = useVpnStatus();
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    void refreshVpnStatus();
    const lg = await call<string[]>("vpn.log").catch(() => []);
    setLog(lg ?? []);
  };
  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), 3000);
    return () => clearInterval(id);
  }, []);
  const run = async (cmd: string, args: Record<string, unknown> = {}) => {
    setBusy(true);
    try {
      await call(cmd, args);
    } finally {
      setBusy(false);
      void refresh();
    }
  };
  const on = vpn?.state === "on";
  return (
    <>
      <Card
        title={t("VPN Proton trong MuseMulti")}
        sub={t("Mọi tài khoản đi qua một VPN chung duy nhất. VPN chưa xanh thì tài khoản và việc đều dừng, không bao giờ đi mạng trực tiếp.")}
      >
        <div className="flex flex-wrap items-center gap-3">
          <Pill tone={on ? "ok" : vpn?.state === "starting" ? "attention" : "danger"}>{on ? t("VPN đang bật") : vpn?.state === "starting" ? t("Đang kết nối VPN…") : t("VPN chưa sẵn sàng")}</Pill>
          {vpn?.loc && <span className="text-sm text-ink-2">{t("Nước ra: {loc} ({colo})", { loc: vpn.loc, colo: vpn.colo })}</span>}
          {vpn?.endpoint && <span className="font-mono text-xs text-ink-3">{vpn.endpoint}</span>}
        </div>
        {vpn?.detail && <p className="text-sm leading-relaxed text-ink-2">{vpn.detail}</p>}
        {vpn && vpn.state !== "on" && vpn.state !== "starting" && (
          <p className="rounded-[10px] bg-danger-soft px-3 py-2 text-sm font-medium text-danger-ink" role="alert">
            {t("Tài khoản đang bị giữ: chỉ kết nối khi nước ra đã xác minh đúng nước đã chọn (JP/SG), không bao giờ ID. Nhập cấu hình WireGuard Proton một lần tại đây; MuseMulti tự kết nối, không cần mở app Proton.")}
          </p>
        )}
        {s && (
          <Row label={t("Nước ra VPN ưu tiên")} hint={t("MuseMulti tự kết nối cấu hình Proton của nước này khi khởi động; cổng chỉ mở khi nước ra đã xác minh đúng nước đó.")}>
            <Segmented
              label={t("Nước ra VPN ưu tiên")}
              value={s.vpnCountry ?? "JP"}
              onChange={(v) => void setSetting("vpnCountry", v).then(() => run("vpn.restart"))}
              options={[
                { value: "JP", label: "JP" },
                { value: "SG", label: "SG" },
              ]}
            />
          </Row>
        )}
        <p className="text-sm leading-relaxed text-ink-2">
          {t("Tải tệp WireGuard (.conf) một lần từ tài khoản Proton của bạn (trang Proton › Downloads › WireGuard, chọn máy chủ JP/SG), rồi nhập tại đây. Cấu hình lưu mã hoá trong MuseMulti; sau đó app tự kết nối VPN mỗi lần khởi động, không cần mở app Proton.")}
        </p>
        {(["JP", "SG"] as const).map((c) => {
          const imported = !!vpn?.importedCountries?.includes(c);
          return (
            <Row key={c} label={t("Cấu hình Proton {country}", { country: c })} hint={imported ? t("Đã nhập; MuseMulti tự kết nối khi khởi động.") : t("Chưa nhập.")}>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy} onClick={() => void run("vpn.import", { country: c })}>
                  {imported ? t("Nhập lại {country}", { country: c }) : t("Nhập cấu hình {country}", { country: c })}
                </Button>
                {imported && (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run("vpn.remove", { country: c })}>
                    {t("Xoá {country}", { country: c })}
                  </Button>
                )}
              </div>
            </Row>
          );
        })}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => void run("vpn.restart")}>
            {t("Kết nối lại VPN")}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              void navigator.clipboard.writeText(log.join("\n"));
              pushToast({ tone: "ok", title: t("Đã chép nhật ký VPN") }, 2500);
            }}
          >
            {t("Chép nhật ký VPN")}
          </Button>
        </div>
        {!compact && log.length > 0 && (
          <pre className="max-h-56 overflow-auto rounded-[10px] bg-ink/5 p-3 font-mono text-[11px] leading-relaxed text-ink-2" data-selectable>
            {log.slice(-40).join("\n")}
          </pre>
        )}
      </Card>
      {!compact && s && (
        <Card title={t("Tự động duyệt")} sub={t("Tự bấm mọi nút duyệt trên muse.ai. Mặc định bật cho tài khoản phụ; tắt riêng cho tài khoản chính trong màn Tài khoản.")}>
          <Row label={t("Tự động duyệt (toàn app)")} hint={t("Tắt là dừng ngay ở lượt kiểm tiếp theo.")}>
            <Switch label={t("Tự động duyệt (toàn app)")} checked={s.autoApproveGlobal} onChange={(v) => void setSetting("autoApproveGlobal", v)} />
          </Row>
          <Row label={t("Làm mờ email trên trang Muse")} hint={t("Che địa chỉ email khi quay màn hình.")}>
            <Switch label={t("Làm mờ email trên trang Muse")} checked={s.hideEmail} onChange={(v) => void setSetting("hideEmail", v)} />
          </Row>
          <div>
            <Button size="sm" variant="secondary" onClick={() => void act("accounts.exportCsv", {}, t("Đã xuất CSV tài khoản"))}>
              {t("Xuất CSV tài khoản")}
            </Button>
          </div>
        </Card>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ v3.1
/** Number setting saved debounced, like Execution's NumberSetting: typing never spams settings.set. */
function OverloadNumber({ label, hint, keyName, value, min, max, step = 1, suffix }: { label: string; hint: string; keyName: "overloadRetryMax" | "overloadRetryDelaySec"; value: number; min: number; max: number; step?: number; suffix?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  useEffect(() => {
    if (v === value || !Number.isInteger(v) || v < min || v > max) return;
    const timer = setTimeout(() => void act("settings.set", { key: keyName, value: v }), 400);
    return () => clearTimeout(timer);
  }, [v, value, keyName, min, max]);
  return (
    <Row label={label} hint={hint}>
      <Stepper label={label} value={v} onChange={setV} min={min} max={max} step={step} suffix={suffix} />
    </Row>
  );
}

/** Encrypted backup export/restore (backup.export / backup.restore). The passphrase is never stored by the UI. */
function BackupCard() {
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState<"export" | "restore" | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const run = async (kind: "export" | "restore") => {
    if (!passphrase || busy) return;
    setBusy(kind);
    const r = await act<{ path?: string; note?: string; restartRequired?: boolean } | null>(kind === "export" ? "backup.export" : "backup.restore", { passphrase });
    setBusy(null);
    setConfirmRestore(false);
    if (r === undefined) return;
    setPassphrase("");
    pushToast({ tone: "ok", title: kind === "export" ? t("Đã xuất bản sao lưu") : t("Đã khôi phục từ bản sao lưu"), body: r?.note ?? r?.path }, r?.restartRequired ? 20000 : 6000);
  };
  return (
    <Card title={t("Sao lưu mã hoá")} sub={t("Xuất toàn bộ dữ liệu app thành một tệp mã hoá bằng mật khẩu riêng, hoặc khôi phục từ tệp đó. Mật khẩu không được lưu lại — mất mật khẩu là không mở được bản sao lưu.")}>
      <div className="flex flex-wrap items-center gap-3">
        <TextInput
          type="password"
          autoComplete="new-password"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          placeholder={t("Mật khẩu sao lưu")}
          aria-label={t("Mật khẩu sao lưu")}
          className="min-w-[220px] flex-1"
        />
        <Button icon={<FileArchive className="size-4" />} loading={busy === "export"} disabled={!passphrase || !!busy} onClick={() => void run("export")}>
          {t("Xuất sao lưu")}
        </Button>
        <Button variant="secondary" icon={<Upload className="size-4" />} loading={busy === "restore"} disabled={!passphrase || !!busy} onClick={() => setConfirmRestore(true)}>
          {t("Khôi phục sao lưu")}
        </Button>
      </div>
      <Confirm
        open={confirmRestore}
        title={t("Khôi phục từ bản sao lưu?")}
        body={t("Dữ liệu hiện tại sẽ bị thay bằng dữ liệu trong bản sao lưu. App sẽ hỏi chọn tệp và mở nó bằng mật khẩu anh vừa nhập.")}
        confirmLabel={t("Khôi phục")}
        cancelLabel={t("Không")}
        danger
        safeFocus
        busy={busy === "restore"}
        onCancel={() => setConfirmRestore(false)}
        onConfirm={() => void run("restore")}
      />
    </Card>
  );
}

interface PrivateUpdateResult {
  releaseNotes?: string | null;
  available?: boolean;
  updateAvailable?: boolean;
  latestVersion?: string;
  version?: string;
  currentVersion?: string;
  message?: string;
  url?: string;
  htmlUrl?: string;
}

interface AutoUpdateStatusView {
  enabled: boolean;
  state: string;
  current: string;
  latest: string | null;
  message: string | null;
  checkedAt: number | null;
  justUpdated: { from: string; to: string; notes: string | null } | null;
}

/**
 * MuseMulti update (update.checkPrivate / installPrivate / autoStatus): the repo is public, so no token
 * is required. Automatic update (default on) checks on open and every 12 hours, downloads + verifies in
 * the background and installs only while no job runs; the manual check/install buttons always work.
 */
function PrivateUpdateCard() {
  const settings = useUi((x) => x.snap?.settings);
  const [token, setToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<PrivateUpdateResult | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installMessage, setInstallMessage] = useState<string | null>(null);
  const [auto, setAuto] = useState<AutoUpdateStatusView | null>(null);
  useEffect(() => {
    let live = true;
    const load = async () => {
      const r = await act<AutoUpdateStatusView | null>("update.autoStatus");
      if (live && r) setAuto(r);
    };
    void load();
    const id = setInterval(() => void load(), 5000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, []);
  const saveToken = async () => {
    setSaving(true);
    const r = await act("update.setToken", { token });
    setSaving(false);
    if (r === undefined) return;
    setToken("");
    pushToast({ tone: "ok", title: token ? t("Đã lưu token GitHub") : t("Đã xoá token GitHub") }, 3500);
  };
  const check = async () => {
    setChecking(true);
    const r = await act<PrivateUpdateResult | null>("update.checkPrivate");
    setChecking(false);
    if (r !== undefined) setResult(r ?? {});
  };
  const install = async () => {
    setInstalling(true);
    const r = await act<{ message?: string } | null>("update.installPrivate");
    setInstalling(false);
    if (r !== undefined) setInstallMessage(r?.message ?? null);
  };
  const dismissJustUpdated = async () => {
    const r = await act<AutoUpdateStatusView | null>("update.dismissAutoJustUpdated");
    if (r) setAuto(r);
  };
  const available = !!(result?.available ?? result?.updateAvailable);
  const latest = result?.latestVersion ?? result?.version;
  const url = result?.url ?? result?.htmlUrl;
  const autoOn = settings?.autoUpdate !== false;
  return (
    <Card title={t("Cập nhật MuseMulti")} sub={t("Kho GitHub của MuseMulti đã công khai nên không cần token. Token tuỳ chọn vẫn được lưu mã hoá và không hiện lại.")}>
      {auto?.justUpdated && (
        <div className="flex flex-col gap-1.5 rounded-[12px] bg-accent-soft px-3 py-2.5" role="status">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-base font-medium text-ink">{t("Đã cập nhật từ {from} lên {version}", { from: auto.justUpdated.from, version: auto.justUpdated.to })}</p>
            <Button size="sm" variant="ghost" onClick={() => void dismissJustUpdated()}>
              {t("Đóng")}
            </Button>
          </div>
          {auto.justUpdated.notes && (
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap font-sans text-sm leading-relaxed text-ink-2" data-selectable>{auto.justUpdated.notes}</pre>
          )}
        </div>
      )}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-ink">{t("Cập nhật tự động")}</p>
          <p className="text-xs leading-relaxed text-ink-2">
            {t("Kiểm tra khi mở app và mỗi 12 giờ, tải và kiểm SHA-256 ở nền, rồi chỉ cài và khởi động lại khi không có việc nào đang chạy. Tắt là quay về thủ công hoàn toàn.")}
          </p>
          {autoOn && auto?.message && <p className="mt-1 text-sm text-ink-2">{t(auto.message)}</p>}
        </div>
        <Switch label={t("Cập nhật tự động")} checked={autoOn} onChange={(v) => void setSetting("autoUpdate", v)} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <TextInput
          type="password"
          autoComplete="off"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder={t("Token GitHub (tuỳ chọn)")}
          aria-label={t("Token GitHub (tuỳ chọn)")}
          className="min-w-[220px] flex-1"
        />
        <Button variant="secondary" loading={saving} onClick={() => void saveToken()}>
          {t("Lưu token")}
        </Button>
        <Button icon={<RefreshCw className="size-4" />} loading={checking} onClick={() => void check()}>
          {t("Kiểm tra cập nhật ngay")}
        </Button>
      </div>
      <p className="text-sm text-ink-2">{t("Để trống rồi bấm Lưu token là xoá token đã lưu.")}</p>
      {result && (
        <div className="flex flex-col gap-1.5" role="status">
          {result.message ? (
            <p className="text-base text-ink">{t(result.message)}</p>
          ) : available ? (
            <p className="flex flex-wrap items-center gap-2 text-base text-ink">
              <Pill tone="accent">{t("Có bản mới")}</Pill>
              {latest && <span className="font-medium">{latest}</span>}
            </p>
          ) : (
            <p className="text-base text-ink">{t("Bạn đang dùng bản mới nhất")}</p>
          )}
          {result.currentVersion && <p className="text-sm text-ink-2">{t("Phiên bản đang dùng: {version}", { version: result.currentVersion })}</p>}
          {result.releaseNotes && (
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium text-ink">{t("Có gì mới")}</p>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-[10px] bg-ink/5 p-3 font-sans text-sm leading-relaxed text-ink-2" data-selectable>{result.releaseNotes}</pre>
            </div>
          )}
          {available && !result.message && (
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" loading={installing} onClick={() => void install()}>
                {t("Tải xuống và cài đặt")}
              </Button>
              <span className="text-sm text-ink-2">{t("Cài thủ công ngay; app tự khởi động lại sau khi cài.")}</span>
            </div>
          )}
          {installMessage && <p className="text-base text-ink">{t(installMessage)}</p>}
          {url && (
            <code className="truncate rounded-[10px] bg-ink/5 px-3 py-2 font-mono text-xs text-ink" data-selectable title={url}>
              {url}
            </code>
          )}
        </div>
      )}
    </Card>
  );
}
