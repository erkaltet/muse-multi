import { AlertTriangle, Bell, Cable, Copy, FileArchive, FolderOpen, Gauge, Info, ListOrdered, MoreHorizontal, Network, Plug, RefreshCw, Shield, SlidersHorizontal, Trash2, Upload, Unlink } from "lucide-react";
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
import { Button, Empty, IconButton, Pill, SectionTitle, Segmented, Spinner, Switch } from "../components/ui";
import { act, call } from "../lib/api";
import { IS_LINUX, IS_MAC, IS_WINDOWS } from "../lib/platform";
import { navigate, useRoute } from "../lib/router";
import { pushToast, useUi } from "../lib/store";
import { cx } from "../lib/ui";
import { ApiSettings } from "./SettingsApi";
import { UpdateCard, useUpdateDot } from "./SettingsUpdate";
import { RunSettings } from "./Execution";
import { LanguageSwitch } from "../components/LanguageSwitch";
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
          {tab === "proxy" ? <ProxySettings /> : tab === "run" ? <RunSettings /> : tab === "queue" ? <QueueSettings /> : tab === "notifications" ? <NotifySettings /> : tab === "api" ? <ApiSettings /> : tab === "security" ? <SecuritySettings /> : tab === "diagnostics" ? <Diagnostics /> : tab === "about" ? <About /> : <General />}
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
          label={IS_WINDOWS ? t("Mở MuseMulti khi đăng nhập Windows") : t("Mở MuseMulti khi đăng nhập máy")}
          hint={IS_LINUX ? t("Mở ẩn cửa sổ và tiếp tục hàng chờ. Màn hình không có khay hệ thống thì chạy lại muse4ai để hiện cửa sổ.") : IS_MAC ? t("Mở khi anh đăng nhập máy và tiếp tục hàng chờ. Chưa được kiểm trên máy Mac.") : t("Mở thu nhỏ dưới khay, tiếp tục hàng chờ.")}
        >
          <Switch label={IS_WINDOWS ? t("Mở khi đăng nhập Windows") : t("Mở khi đăng nhập máy")} checked={s.launchAtLogin} onChange={(v) => void setSetting("launchAtLogin", v)} />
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
  const [vpn, setVpn] = useState<{ state: string; detail: string; endpoint: string; loc: string; colo: string } | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    const st = await call<typeof vpn>("vpn.status").catch(() => null);
    if (st) setVpn(st);
    const lg = await call<string[]>("vpn.log").catch(() => []);
    setLog(lg ?? []);
  };
  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), 3000);
    return () => clearInterval(id);
  }, []);
  const run = async (cmd: string) => {
    setBusy(true);
    try {
      await call(cmd);
    } finally {
      setBusy(false);
      void refresh();
    }
  };
  const on = vpn?.state === "on";
  return (
    <>
      <Card
        title={t("VPN chung (WARP)")}
        sub={t("Mọi tài khoản đi qua một VPN chung duy nhất. VPN chưa xanh thì tài khoản và việc đều dừng, không bao giờ đi mạng trực tiếp.")}
      >
        <div className="flex flex-wrap items-center gap-3">
          <Pill tone={on ? "ok" : vpn?.state === "starting" ? "attention" : "danger"}>{on ? t("VPN đang bật") : vpn?.state === "starting" ? t("Đang kết nối VPN…") : t("VPN chưa sẵn sàng")}</Pill>
          {vpn?.loc && <span className="text-sm text-ink-2">{t("Nước ra: {loc} ({colo})", { loc: vpn.loc, colo: vpn.colo })}</span>}
          {vpn?.endpoint && <span className="font-mono text-xs text-ink-3">{vpn.endpoint}</span>}
        </div>
        {vpn?.detail && <p className="text-sm leading-relaxed text-ink-2">{vpn.detail}</p>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => void run("vpn.restart")}>
            {t("Bật lại VPN")}
          </Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run("vpn.reset")}>
            {t("Đăng ký lại VPN")}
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
