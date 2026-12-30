import QtQuick
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "PanelModel.js" as Model

// The panel under the bar icon. It shows what the weeklog command reports and
// passes on what is asked; the command does all the work, in its own process.
Panel {
  id: root
  manageIpc: false

  // Set by BarWidget.qml, which the bar knows this panel by.
  property var anchorItem: null
  property var hostWidget: null
  property var status: null
  readonly property var barIdentity: hostWidget || root

  readonly property string folder: decodeURIComponent(Qt.resolvedUrl(".").toString().replace(/^file:\/\//, "").replace(/\/$/, ""))
  property string launcher: folder + "/bin/weeklog"

  property string page: "week"
  property var view: null
  property var repos: null
  property var repoWarnings: []
  property var schedule: null
  property var samples: null // { folder, files, skipped }
  property var ai: null // { use, services }
  property var models: []
  property string aiCheck: "" // "", working or done
  readonly property var service: Model.chosen(root.ai)
  property string errorText: ""
  property bool copied: false
  // By question, so they outlast a reload of the view. Only what differs from
  // the saved answers is written back.
  property var questions: []
  property var answers: ({})
  property bool answersChanged: false

  readonly property bool working: status !== null && status.state === "working"
  readonly property string problem: errorText !== "" ? errorText
    : status !== null && status.state === "problem" ? String(status.error || catalog.t("icon.problem")) : ""

  readonly property color contentForeground: bar ? bar.foreground : Commons.Color.foreground
  readonly property string contentFontFamily: bar ? bar.fontFamily : Style.font.family

  function open() {
    root.errorText = ""
    root.page = "week"
    root.controller.show()
    root.refresh()
    helper.run(["seen"], "", null)
  }

  function close() {
    root.saveAnswers()
    root.controller.hide()
  }

  function switchPanel(direction) {
    return root.bar && typeof root.bar.switchPanelFrom === "function" ? root.bar.switchPanelFrom(root.barIdentity, direction) : false
  }

  // Each step of a job changes the status; only its end changes the week.
  onStatusChanged: if (root.opened && !root.working) root.refresh()

  function refresh() {
    helper.run(["show", "--json"], "", function(reply) {
      if (!reply.ok) { root.errorText = reply.error; return }
      root.receive(reply.data)
    })
  }

  function receive(view) {
    var asked = (view.questions || []).map(function(q) { return q.question })
    if (JSON.stringify(asked) !== JSON.stringify(root.questions)) {
      var saved = {}
      view.questions.forEach(function(q) { saved[q.question] = q.answer })
      root.answers = saved
      root.answersChanged = false
      root.questions = asked
    }
    root.view = view
  }

  function answer(question, text) {
    if ((root.answers[question] || "") === text) return
    root.answers[question] = text
    root.answersChanged = true
  }

  function saveAnswers() {
    if (!root.answersChanged || !root.view || !root.view.week) return
    root.answersChanged = false
    var list = root.questions.map(function(q) { return { question: q, answer: root.answers[q] || "" } })
    helper.run(["answers", "--week", root.view.week.id], JSON.stringify(list), function(reply) {
      if (!reply.ok) { root.answersChanged = true; root.errorText = reply.error }
    })
  }

  function start(args) {
    if (root.working) return
    root.errorText = ""
    helper.run(["start"].concat(args), "", function(reply) { if (!reply.ok) root.errorText = reply.error })
    root.scrollToTop()
  }

  function collect() {
    root.saveAnswers()
    root.start(["run", "--days", "7"])
  }

  function write() {
    root.saveAnswers()
    root.start(["draft", "--week", root.view.week.id])
  }

  function retry() {
    if (root.errorText !== "") { root.errorText = ""; root.refresh() }
    else if (root.status && root.status.task === "draft" && root.view && root.view.week) root.write()
    else root.collect()
  }

  function edit(path) {
    Quickshell.execDetached(["omarchy-launch-editor", path])
    root.close()
  }

  function openSamples() {
    Quickshell.execDetached(["xdg-open", root.samples.folder])
    root.close()
  }

  function copyDraft() {
    helper.run(["copy", "--week", root.view.week.id], "", function(reply) {
      if (!reply.ok) { root.errorText = reply.error; return }
      root.copied = true
      copiedTimer.restart()
    })
  }

  function showSetup() {
    root.page = "setup"
    root.aiCheck = ""
    root.setAi(["status"], "")
    helper.run(["samples", "--json"], "", function(reply) {
      if (reply.ok) root.samples = reply.data
      else root.errorText = reply.error
    })
    root.setSchedule("status")
    root.loadRepos()
    root.settle()
  }

  function showWeek() {
    root.page = "week"
    root.refresh()
    root.settle()
  }

  function loadRepos() {
    helper.run(["repos", "--json"], "", function(reply) {
      if (!reply.ok) { root.errorText = reply.error; return }
      root.repos = reply.data.repos
      root.repoWarnings = reply.data.warnings
    })
  }

  function toggleRepo(repo) {
    if (repo.setting === "ignored") return
    var next = Model.settingAfterToggle(repo)
    root.repos = root.repos.map(function(r) { return r.name === repo.name ? Object.assign({}, r, { setting: next }) : r })
    helper.run(["repo", "--exact", "--article", next, "--", repo.name], "", function(reply) {
      if (!reply.ok) { root.errorText = reply.error; root.loadRepos() }
    })
  }

  // Every change answers with the whole state, so the page shows what is saved.
  function setAi(args, input) {
    var before = root.service
    root.aiCheck = ""
    helper.run(["ai"].concat(args, ["--json"]), input, function(reply) {
      if (!reply.ok) { root.errorText = reply.error; root.scrollToTop(); return }
      root.errorText = ""
      root.ai = reply.data
      if (Model.needsModels(before, root.service, args[0])) root.loadModels()
    })
  }

  function loadModels() {
    root.models = []
    if (!root.service || !Model.canList(root.service)) return
    var asked = root.service.id
    helper.run(["ai", "models", "--json"], "", function(reply) {
      if (!root.service || root.service.id !== asked) return
      if (!reply.ok) { root.errorText = reply.error; root.scrollToTop(); return }
      root.models = reply.data
    })
  }

  function checkAi() {
    root.aiCheck = "working"
    helper.run(["ai", "check", "--json"], "", function(reply) {
      root.aiCheck = reply.ok ? "done" : ""
      root.errorText = reply.ok ? "" : reply.error
      if (!reply.ok) root.scrollToTop()
    })
  }

  function setSchedule(action) {
    helper.run(["schedule"].concat(action, ["--json"]), "", function(reply) {
      if (!reply.ok) { root.errorText = reply.error; root.scrollToTop(); return }
      root.schedule = reply.data
    })
  }

  function toggleSchedule() {
    if (!root.schedule) return
    var next = !root.schedule.on
    root.schedule = Object.assign({}, root.schedule, { on: next, next: null })
    root.setSchedule(next ? "on" : "off")
  }

  function toggleWeeklyArticle() {
    if (!root.schedule) return
    var next = !root.schedule.article
    root.schedule = Object.assign({}, root.schedule, { article: next })
    root.setSchedule(["article", next ? "on" : "off"])
  }

  function scrollToTop() { if (panel.loadedContent) panel.loadedContent.scroll.contentY = 0 }
  function settle() {
    root.scrollToTop()
    if (panel.loadedContent) panel.loadedContent.forceActiveFocus()
  }

  function weekTitle() {
    if (root.page === "setup") return catalog.t("title.setup")
    if (!root.view) return ""
    if (!root.view.week) return catalog.t("title.empty")
    var locale = Qt.locale(Commons.I18n.formatLocale)
    return catalog.t("title.week").arg(new Date(root.view.week.start).toLocaleDateString(locale, "d MMM"))
      .arg(new Date(root.view.week.end).toLocaleDateString(locale, "d MMM"))
  }

  Commons.Translations { id: catalog; directory: Qt.resolvedUrl("i18n") }
  Helper { id: helper; launcher: root.launcher }
  Timer { id: copiedTimer; interval: 2000; onTriggered: root.copied = false }

  KeyboardPanel {
    id: panel
    anchorItem: root.anchorItem
    owner: root.barIdentity
    bar: root.bar
    open: root.opened
    focusTarget: panel.loadedContent
    contentWidth: panel.fittedContentWidth(Style.space(560))
    contentHeight: panel.fittedContentHeight(panel.loadedContentHeight, Style.space(720))

    content: PanelContent {
      anchors.fill: parent
      host: root
      strings: catalog
    }
  }
}
