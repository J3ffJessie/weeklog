// Decisions behind the panel, kept free of QML so that Node can test them.

function parseStatus(text) {
  try {
    var value = JSON.parse(text)
    return value && typeof value === "object" && typeof value.state === "string" ? value : null
  } catch (error) {
    return null
  }
}

// empty: nothing collected yet. ready: something new to look at.
function iconState(status) {
  if (!status) return "empty"
  if (status.state === "working" || status.state === "problem") return status.state
  if ((status.state === "rundown" || status.state === "draft") && status.seen !== true) return "ready"
  return "idle"
}

function parseReply(exitCode, output, errors) {
  if (exitCode !== 0) {
    var lines = String(errors || "").split("\n").filter(function(line) { return line.indexOf("weeklog: ") === 0 })
    return { ok: false, data: null, error: lines.length ? lines[lines.length - 1].slice(9) : "weeklog stopped without an answer" }
  }
  if (String(output || "").trim() === "") return { ok: true, data: null, error: "" }
  try {
    return { ok: true, data: JSON.parse(output), error: "" }
  } catch (error) {
    return { ok: false, data: null, error: "weeklog sent an answer that could not be read" }
  }
}

function feedsArticle(repo) {
  return repo.setting === "on" || (repo.setting === "default" && repo.public === true)
}

// The narrowest setting that does it. For a public repo "default" allows pushed
// work only, where "on" would allow commits nobody else can see yet.
function settingAfterToggle(repo) {
  if (feedsArticle(repo)) return repo.public ? "off" : "default"
  return repo.public ? "default" : "on"
}

if (typeof module !== "undefined") module.exports = { parseStatus: parseStatus, iconState: iconState, parseReply: parseReply, feedsArticle: feedsArticle, settingAfterToggle: settingAfterToggle }
