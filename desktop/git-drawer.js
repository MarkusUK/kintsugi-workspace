'use strict'
;(function initGitDiffDrawer() {
  let drawer = null
  let statusData = null
  let selectedFile = null
  let diffData = null
  let loadingStatus = false
  let loadingDiff = false
  let errorText = ''

  function ensureDrawer() {
    if (drawer && drawer.isConnected) return drawer
    drawer = document.createElement('aside')
    drawer.id = 'gitDiffDrawer'
    drawer.setAttribute('aria-label', 'Git changes and diff')
    drawer.hidden = true
    document.body.append(drawer)
    drawer.addEventListener('click', event => {
      if (event.target.closest('[data-git-close]')) return close()
      if (event.target.closest('[data-git-refresh]')) return refresh()
      const fileBtn = event.target.closest('[data-git-file]')
      if (fileBtn) {
        const idx = Number(fileBtn.dataset.gitFile)
        const f = statusData?.files?.[idx]
        if (f) selectFile(f)
      }
    })
    return drawer
  }

  function renderDiffHtml(raw) {
    if (!raw) return '<p class="muted gitEmpty">No line diff to display.</p>'
    const lines = raw.split(/\r?\n/)
    return '<pre class="gitDiffCode">' + lines.map(line => {
      let cls = 'gdCtx'
      if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff --git') || line.startsWith('index ')) cls = 'gdMeta'
      else if (line.startsWith('@@')) cls = 'gdHunk'
      else if (line.startsWith('+')) cls = 'gdAdd'
      else if (line.startsWith('-')) cls = 'gdDel'
      return `<span class="${cls}">${h(line)}</span>`
    }).join('\n') + '</pre>'
  }

  function paint() {
    const el = ensureDrawer()
    if (el.hidden) return
    const repoLabel = team?.cwd ? projectName(team.cwd) : 'Workspace'
    const files = statusData?.files || []
    const badgeColor = code => code === '?' || code === 'A' ? 'add' : code === 'D' ? 'del' : 'mod'

    el.innerHTML = `
      <div class="gitDrawerHead">
        <div class="gitDrawerTitle">
          ${icon('branch')}
          <strong>${h(repoLabel)}</strong>
          ${statusData?.branch ? `<span class="gitBranchPill">${h(statusData.branch)}</span>` : ''}
          ${statusData?.tracking ? `<span class="muted gitTrack">${h(statusData.tracking)}</span>` : ''}
        </div>
        <div class="row gitDrawerBtns">
          <button type="button" class="tool" data-git-refresh title="Refresh git status" aria-label="Refresh git status">${icon('reset')}</button>
          <button type="button" class="tool" data-git-close title="Close (Esc)" aria-label="Close Git diff">${icon('close')}</button>
        </div>
      </div>
      <div class="gitSummaryBar">
        <span>${loadingStatus ? 'Checking git status…' : files.length ? `${files.length} changed file${files.length === 1 ? '' : 's'}` : 'Working tree clean'}</span>
        ${statusData && (statusData.totalAdded || statusData.totalRemoved)
          ? `<span class="gitTotals"><b class="gdAdd">+${statusData.totalAdded}</b> <b class="gdDel">-${statusData.totalRemoved}</b></span>`
          : ''}
      </div>
      ${errorText ? `<p class="warning gitErr">${h(errorText)}</p>` : ''}
      <div class="gitDrawerBody">
        <div class="gitFileList">
          ${files.length ? files.map((f, idx) => {
            const active = selectedFile && selectedFile.path === f.path
            const statText = f.binary ? 'bin' : (f.added || f.removed ? `+${f.added} -${f.removed}` : '')
            return `<button type="button" class="gitFileRow${active ? ' active' : ''}" data-git-file="${idx}" title="${h(f.path)}">
              <span class="gitCode ${badgeColor(f.code)}">${h(f.code)}</span>
              <span class="gitFilePath">${h(f.path)}</span>
              ${f.staged ? '<span class="gitStagedTag">staged</span>' : ''}
              ${statText ? `<span class="gitStat">${h(statText)}</span>` : ''}
            </button>`
          }).join('') : `<p class="muted gitEmpty">${loadingStatus ? 'Loading…' : 'No uncommitted changes in this repository.'}</p>`}
        </div>
        <div class="gitDiffPane">
          ${selectedFile ? `<div class="gitDiffFileHead"><code>${h(selectedFile.path)}</code>${diffData?.truncated ? '<span class="muted">Truncated</span>' : ''}</div>` : ''}
          ${loadingDiff
            ? '<p class="muted gitEmpty">Loading diff…</p>'
            : diffData?.binary
              ? '<p class="muted gitEmpty">Binary file changed.</p>'
              : selectedFile
                ? renderDiffHtml(diffData?.diff || '')
                : '<p class="muted gitEmpty">Select a file above to inspect its diff.</p>'}
        </div>
      </div>`
  }

  async function selectFile(file) {
    if (!team || !kin.gitDiff) return
    selectedFile = file
    diffData = null
    loadingDiff = true
    errorText = ''
    paint()
    try {
      diffData = await kin.gitDiff(team.id, file.path, {
        staged: file.staged && !file.unstaged,
        untracked: !!file.untracked
      })
    } catch (err) {
      errorText = String(err.message || err).replace(/^Error invoking remote method '[^']+': Error: /, '')
    } finally {
      loadingDiff = false
      paint()
    }
  }

  async function refresh() {
    if (!team || team.kind === 'terminal' || !kin.gitStatus) return
    loadingStatus = true
    errorText = ''
    paint()
    try {
      statusData = await kin.gitStatus(team.id)
      const stillThere = selectedFile && statusData.files.find(f => f.path === selectedFile.path)
      selectedFile = stillThere || statusData.files[0] || null
      diffData = null
      loadingStatus = false
      paint()
      if (selectedFile) await selectFile(selectedFile)
    } catch (err) {
      loadingStatus = false
      errorText = String(err.message || err).replace(/^Error invoking remote method '[^']+': Error: /, '')
      paint()
    }
  }

  function open() {
    if (!team || team.kind === 'terminal') {
      toast('Git diff is available inside repository workspaces.')
      return
    }
    const el = ensureDrawer()
    el.hidden = false
    refresh()
  }

  function close() {
    if (drawer) drawer.hidden = true
  }

  function toggle() {
    if (drawer && !drawer.hidden) close()
    else open()
  }

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && drawer && !drawer.hidden) {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }, true)

  window.kinGitDrawer = { open, close, toggle, refresh }
})()
