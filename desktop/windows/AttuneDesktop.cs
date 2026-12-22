using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using Drawing = System.Drawing;
using Forms = System.Windows.Forms;

namespace AttuneDesktop
{
    internal sealed class DesktopApp : Application
    {
        private readonly string settingsPath;
        private readonly string appearancePath;
        private readonly Settings settings;
        private readonly Portraits portraits;
        private readonly PetWindow pet;
        private readonly Forms.NotifyIcon tray;
        private readonly Drawing.Icon trayIcon;
        private readonly ContextMenu menu = new ContextMenu();
        private readonly Forms.ContextMenuStrip trayMenu = new Forms.ContextMenuStrip();
        private readonly int desktopPid;
        private readonly TextWriter output;
        private IntPtr desktopWindow;
        private bool shown;
        private bool checkingUpdate;
        private bool installingUpdate;
        private bool checkingBalance;
        private Action updateFinished;

        [STAThread]
        private static void Main(string[] args)
        {
            int pid;
            if (args.Length != 3 || !int.TryParse(args[0], out pid) || pid <= 0 || !Path.IsPathRooted(args[1])
                || (args[2] != "show" && args[2] != "restore"))
                return;

            using (var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true })
            {
                var app = new DesktopApp(pid, args[1], output);
                var reader = new Thread(app.ReadCommands) { IsBackground = true };
                if (args[2] == "show" || app.settings.Visible.GetValueOrDefault(true)) app.ShowPet();
                else app.Send("hidden");
                reader.Start();
                app.Run();
            }
        }

        private DesktopApp(int desktopPid, string directory, TextWriter output)
        {
            this.desktopPid = desktopPid;
            this.output = output;
            desktopWindow = Native.FindDesktopWindow(desktopPid);
            ShutdownMode = ShutdownMode.OnExplicitShutdown;
            settingsPath = Path.Combine(directory, "desktop-window.json");
            appearancePath = Path.Combine(directory, "appearance.json");
            settings = Settings.Load(settingsPath);
            portraits = new Portraits(appearancePath);
            pet = new PetWindow(portraits, point =>
            {
                settings.Left = point.X;
                settings.Top = point.Y;
                SaveSettings();
            }, ActivateDesktop);
            pet.Closed += (sender, args) => Shutdown();
            pet.SetMenu(menu);
            pet.SetMotion(settings.Motion.GetValueOrDefault(true));
            pet.SetChatter(settings.Bubbles.GetValueOrDefault(true));

            using (var stream = Portraits.Resource("pet.ico"))
            using (var icon = new Drawing.Icon(stream))
                trayIcon = (Drawing.Icon)icon.Clone();
            tray = new Forms.NotifyIcon { Icon = trayIcon, Text = "大肥鱼桌宠", ContextMenuStrip = trayMenu };
            tray.DoubleClick += (sender, args) => ShowPet();
            ConfigureMenus();
            tray.Visible = true;
        }

        private void ConfigureMenus()
        {
            MenuAction("默契答题", () =>
            {
                ActivateDesktop();
                Send("quiz");
            });
            MenuAction("查看余额", () =>
            {
                if (checkingBalance) return;
                checkingBalance = true;
                pet.ShowBubble("DeepSeek 余额", "正在查询…", 14);
                Send("balance");
            });

            var check = new MenuItem();
            var trayCheck = new Forms.ToolStripMenuItem();
            var install = new MenuItem();
            var trayInstall = new Forms.ToolStripMenuItem();
            Action refresh = () =>
            {
                check.Header = trayCheck.Text = checkingUpdate && !installingUpdate ? "正在检查更新…" : "检查更新";
                install.Header = trayInstall.Text = installingUpdate ? "正在更新…" : "一键更新 Attune";
                install.IsEnabled = trayInstall.Enabled = check.IsEnabled = trayCheck.Enabled = !checkingUpdate;
            };
            Action<bool> startCheck = (apply) =>
            {
                if (checkingUpdate) return;
                checkingUpdate = true;
                installingUpdate = apply;
                refresh();
                if (apply && pet.IsVisible) pet.ShowBubble("更新 Attune", "正在检查兼容版本，桌宠可能短暂退出。", 8);
                Send(apply ? "upgrade" : "update");
            };
            check.Click += (sender, args) => startCheck(false);
            trayCheck.Click += (sender, args) => startCheck(false);
            install.Click += (sender, args) => startCheck(true);
            trayInstall.Click += (sender, args) => startCheck(true);
            menu.Items.Add(check);
            trayMenu.Items.Add(trayCheck);
            menu.Items.Add(install);
            trayMenu.Items.Add(trayInstall);
            refresh();
            updateFinished = refresh;

            MenuSeparator();
            MenuToggle("气泡闲聊", settings.Bubbles.GetValueOrDefault(true), value =>
            {
                settings.Bubbles = value;
                pet.SetChatter(value);
                SaveSettings();
            });
            MenuToggle("轻动画", settings.Motion.GetValueOrDefault(true), value =>
            {
                settings.Motion = value;
                pet.SetMotion(value);
                SaveSettings();
            });
            MenuAction("显示桌宠", ShowPet, false);
            MenuAction("隐藏桌宠", HidePet);
            MenuAction("退出桌宠", () => { RememberVisibility(false); Shutdown(); });
        }

        private void ActivateDesktop()
        {
            Native.ActivateDesktop(ref desktopWindow, desktopPid);
        }

        private void MenuSeparator()
        {
            menu.Items.Add(new Separator());
            trayMenu.Items.Add(new Forms.ToolStripSeparator());
        }

        private void MenuAction(string name, Action action, bool usePetMenu = true)
        {
            if (usePetMenu)
            {
                var item = new MenuItem { Header = name };
                item.Click += (sender, args) => action();
                menu.Items.Add(item);
            }
            trayMenu.Items.Add(name, null, (sender, args) => action());
        }

        private void MenuToggle(string name, bool value, Action<bool> change)
        {
            var item = new MenuItem { Header = name, IsCheckable = true, IsChecked = value };
            var trayItem = new Forms.ToolStripMenuItem(name) { Checked = value };
            Action toggle = () =>
            {
                value = !value;
                item.IsChecked = trayItem.Checked = value;
                change(value);
            };
            item.Click += (sender, args) => toggle();
            trayItem.Click += (sender, args) => toggle();
            menu.Items.Add(item);
            trayMenu.Items.Add(trayItem);
        }

        private void RememberVisibility(bool value)
        {
            if (settings.Visible == value) return;
            settings.Visible = value;
            SaveSettings();
        }

        private void ShowPet()
        {
            if (!pet.IsVisible)
            {
                pet.Show();
                Drawing.Point? position = null;
                if (!shown && settings.Left.HasValue && settings.Top.HasValue)
                    position = new Drawing.Point(settings.Left.Value, settings.Top.Value);
                pet.Place(position, !shown && !position.HasValue);
                shown = true;
            }
            RememberVisibility(true);
            Send("shown");
        }

        private void HidePet()
        {
            pet.Hide();
            RememberVisibility(false);
            Send("hidden");
        }

        private void Send(string message)
        {
            try { output.WriteLine(message); }
            catch (IOException) { Shutdown(); }
        }

        private void ReadCommands()
        {
            try
            {
                using (var input = new StreamReader(Console.OpenStandardInput()))
                {
                    string line;
                    while ((line = input.ReadLine()) != null)
                    {
                        string command = line;
                        if (Dispatcher.HasShutdownStarted) return;
                        Dispatcher.BeginInvoke(new Action(() => HandleCommand(command)));
                    }
                }
            }
            catch (IOException) { }
            if (!Dispatcher.HasShutdownStarted) Dispatcher.BeginInvoke(new Action(Shutdown));
        }

        private void HandleCommand(string command)
        {
            if (command == "show") ShowPet();
            else if (command == "hide") HidePet();
            else if (command == "appearance")
            {
                portraits.Reload(appearancePath);
                pet.RefreshPose();
            }
            else if (command.StartsWith("update\t", StringComparison.Ordinal) || command.StartsWith("upgrade\t", StringComparison.Ordinal))
            {
                var parts = command.Split('\t');
                if (parts.Length != 4 || !checkingUpdate) return;
                checkingUpdate = false;
                installingUpdate = false;
                updateFinished();
                ShowUpdateResult(parts[1], parts[2], parts[3]);
            }
            else if (command.StartsWith("balance\t", StringComparison.Ordinal))
            {
                var parts = command.Split('\t');
                if (!checkingBalance) return;
                checkingBalance = false;
                ShowBalanceResult(parts.Length >= 3 && parts.Length <= 7 ? parts : new[] { "balance", "error", "" });
            }
        }

        private void ShowBalanceResult(string[] parts)
        {
            string title = parts[2] == "account" ? "DeepSeek 登录账户余额"
                : parts[2] == "api" ? "DeepSeek API Key 余额" : "DeepSeek 余额";
            string message;
            switch (parts[1])
            {
                case "ready": message = String.Join("\n", parts, 3, parts.Length - 3); break;
                case "empty": message = "本次未取得有效金额，请稍后再查。"; break;
                case "missing":
                    message = parts[2] == "account" ? "请在 DSH 重新登录 DeepSeek 账户。"
                        : parts[2] == "api" ? "请检查默认模型的官方 API 地址和密钥设置。"
                        : "请在 DSH 登录 DeepSeek 账户，或在模型设置中添加官方 API Key。";
                    break;
                case "invalid": message = "官方 API Key 未通过验证，请检查模型设置。"; break;
                default:
                    message = parts[2] == "account" ? "账户余额查询失败，请在 DSH 设置中查看登录状态。"
                        : "余额查询失败，请检查网络并重试。";
                    break;
            }
            if (pet.IsVisible) pet.ShowBubble(title, message, 12);
            else tray.ShowBalloonTip(10000, title, message, Forms.ToolTipIcon.None);
        }

        private static void ShowUpdateResult(string status, string current, string latest)
        {
            string message;
            switch (status)
            {
                case "available": message = "发现兼容版本 " + latest + "。右键选择「一键更新 Attune」即可安装。"; break;
                case "current": message = "已是最新版本。"; break;
                case "ahead": message = "当前版本比 npm 公开版 " + latest + " 更新。"; break;
                case "noCompatible": message = "暂时没有适配当前 DSH 的新版正式包。"; break;
                case "manual": message = "发现新版本 " + latest + "。请在 DSH 插件管理中按包名 dsh-attune 安装。"; break;
                case "updated": message = "已更新到 " + latest + "。"; current = latest; break;
                case "restart": message = "已安装 " + latest + "，重启 DSH 后生效。"; break;
                case "overridden": message = "另一份安装优先生效，请在 DSH 插件管理中核对版本。"; break;
                case "restored": message = "更新失败，DSH 已恢复原版本。"; break;
                case "restoreRestart": message = "已装回原版本，请重启 DSH。"; break;
                case "restoreFailed": message = "恢复失败，请从 DSH 插件管理重新安装 dsh-attune。"; break;
                case "cancelled": message = "更新已取消。"; break;
                case "failed": message = "更新未完成，请在 DSH 插件管理中查看详情。"; break;
                default: message = "暂时无法检查更新，请稍后重试。"; break;
            }
            System.Windows.MessageBox.Show("Attune " + current + "\n" + message, "大肥鱼桌宠 · 插件更新");
        }

        private void SaveSettings()
        {
            try { settings.Save(settingsPath); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        protected override void OnExit(ExitEventArgs e)
        {
            tray.Visible = false;
            tray.Dispose();
            trayMenu.Dispose();
            trayIcon.Dispose();
            base.OnExit(e);
        }
    }
}
