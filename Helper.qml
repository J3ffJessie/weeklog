import QtQuick
import Quickshell.Io
import "PanelModel.js" as Model

// Runs weeklog commands one at a time, in the order asked.
Item {
  id: root

  required property string launcher
  property var queue: []
  property var current: null

  // done receives { ok, data, error }.
  function run(args, input, done) {
    root.queue = root.queue.concat([{ args: args, input: input, done: done }])
    root.next()
  }

  function next() {
    if (root.current || !root.queue.length) return
    root.current = root.queue[0]
    root.queue = root.queue.slice(1)
    process.command = [root.launcher].concat(root.current.args)
    process.stdinEnabled = true
    process.running = true
    limit.restart()
  }

  function finish(reply) {
    if (!root.current) return
    var done = root.current.done
    root.current = null
    limit.stop()
    if (done) done(reply)
    Qt.callLater(root.next)
  }

  Process {
    id: process
    stdout: StdioCollector { id: output; waitForEnd: true }
    stderr: StdioCollector { id: errors; waitForEnd: true }
    onStarted: {
      if (root.current && root.current.input) write(root.current.input)
      stdinEnabled = false
    }
    onExited: function(exitCode) { root.finish(Model.parseReply(exitCode, output.text, errors.text)) }
    // A command that cannot start may stop running without ever exiting.
    onRunningChanged: {
      if (!running) Qt.callLater(function() { if (root.current && !process.running) root.finish(Model.parseReply(1, "", "")) })
    }
  }

  // These commands only read files and ask GitHub; the long work is elsewhere.
  Timer {
    id: limit
    interval: 60000
    onTriggered: process.signal(15)
  }
}
