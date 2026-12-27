'use strict'
;(function initGitDiffDrawer() {
  let drawer = null
  let backdrop = null
  let statusData = null
  let selectedFile = null
  let diffData = null
  let loadingStatus = false
  let loadingDiff = false
  let errorText = ''
  let statusReqId = 0
  let diffReqId = 0

  function ensureDrawer() {
    if (!backdrop || !backdrop.isConnected) {
      backdrop = document.createElement('div')
      backdrop.id = 'gitDiffBackdrop'
      backdrop.hidden = true
      backdrop.addEventListener('click', close)
      document.body.append(backdrop)
    }
    if (drawer && drawer.isConnected) return drawer
    drawer = document.createElement('section')
    drawer.id = 'gitDiffDrawer'
    drawer.setAttribute('role', 'complementary')
    drawer.setAttribute('aria-label', 'Git changes and diff')
    drawer.hidden = true
    document.body.append(drawer)
    drawer.addEventListener('click', event => {
      if (event.target.closest('[data-git-close]')) return close()
      if (event.target.closest('[data-git-refresh]')) return refresh()
      if (event.target.closest('[data-git-copy]')) {
        if (diffData?.diff) {
          kin.copy(diffData.diff)
          toast(`Copied diff for ${selectedFile?.path || 'file'}`)
        }
        return
      }
      const fileBtn = event.target.closest('[data-git-file]')
      if (fileBtn) {
        const idx = Number(fileBtn.dataset.gitFile)
        const f = statusData?.files?.[idx]
        if (f) selectFile(f)
      }
    })
    return drawer
  }

  function splitPath(rel) {
    const idx = rel.lastIndexOf('/')
    if (idx === -1) return { name: rel, dir: '' }
    return { name: rel.slice(idx + 1), dir: rel.slice(0, idx) }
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
      return `<span class="${cls}">${h(line || ' ')}</span>`
    }).join('') + '</pre>'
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
          <span class="gitTitleIcon">${icon('branch')}</span>
          <div class="gitTitleMeta">
            <strong>${h(repoLabel)}</strong>
            <div class="gitTitleSub">
              ${statusData?.branch ? `<span class="gitBranchPill">${h(statusData.branch)}</span>` : ''}
              ${statusData?.tracking ? `<span class="gitTrack">${h(statusData.tracking)}</span>` : ''}
              <span class="gitFileCount">${loadingStatus ? 'Checking…' : files.length ? `${files.length} changed file${files.length === 1 ? '' : 's'}` : 'Working tree clean'}</span>
              ${statusData && (statusData.totalAdded || statusData.totalRemoved)
                ? `<span class="gitTotals"><b class="gitPlus">+${statusData.totalAdded}</b><b class="gitMinus">-${statusData.totalRemoved}</b></span>`
                : ''}
            </div>
          </div>
        </div>
        <div class="gitDrawerBtns">
          <button type="button" class="tool" data-git-refresh title="Refresh git status" aria-label="Refresh git status">${icon('reset')}</button>
          <button type="button" class="tool" data-git-close title="Close (Esc)" aria-label="Close Git diff">${icon('close')}</button>
        </div>
      </div>
      ${errorText ? `<p class="warning gitErr">${h(errorText)}</p>` : ''}
      <div class="gitDrawerBody">
        <div class="gitFileList">
          <div class="gitListHead">Changed files</div>
          ${files.length ? files.map((f, idx) => {
            const active = selectedFile && selectedFile.path === f.path
            const parts = splitPath(f.path)
            return `<button type="button" class="gitFileRow${active ? ' active' : ''}" data-git-file="${idx}" title="${h(f.path)}">
              <span class="gitCode ${badgeColor(f.code)}">${h(f.code)}</span>
              <span class="gitFileNames">
                <span class="gitFileName">${h(parts.name)}</span>
                ${parts.dir ? `<span class="gitFileDir">${h(parts.dir)}</span>` : ''}
              </span>
              <span class="gitFileRight">
                ${f.staged ? '<span class="gitStagedTag">staged</span>' : ''}
                ${f.binary ? '<span class="gitStat">bin</span>' : (f.added || f.removed ? `<span class="gitStat"><b class="gitPlus">+${f.added}</b> <b class="gitMinus">-${f.removed}</b></span>` : '')}
              </span>
            </button>`
          }).join('') : `<p class="muted gitEmpty">${loadingStatus ? 'Loading git status…' : 'No uncommitted changes.'}</p>`}
        </div>
        <div class="gitDiffPane">
          ${selectedFile ? `<div class="gitDiffFileHead">
            <code>${h(selectedFile.path)}</code>
            <div class="gitDiffHeadRight">
              ${diffData?.truncated ? '<span class="gitTruncPill">Truncated</span>' : ''}
              ${diffData?.diff && !diffData.binary ? `<button type="button" class="link gitCopyBtn" data-git-copy>${icon('copy')}Copy diff</button>` : ''}
            </div>
          </div>` : ''}
          <div class="gitDiffScroll">
            ${loadingDiff
              ? '<p class="muted gitEmpty">Loading diff…</p>'
              : diffData?.binary
                ? '<p class="muted gitEmpty">Binary file changed — text preview unavailable.</p>'
                : selectedFile
                  ? renderDiffHtml(diffData?.diff || '')
                  : '<p class="muted gitEmpty">Select a changed file to inspect its diff.</p>'}
          </div>
        </div>
      </div>`
  }

  async function selectFile(file) {
    if (!team || !kin.gitDiff) return
    const reqId = ++diffReqId
    const wsId = team.id
    selectedFile = file
    diffData = null
    loadingDiff = true
    errorText = ''
    paint()
    try {
      const res = await kin.gitDiff(wsId, file.path, {
        staged: file.staged && !file.unstaged,
        untracked: !!file.untracked
      })
      if (reqId !== diffReqId || team?.id !== wsId) return
      diffData = res
    } catch (err) {
      if (reqId !== diffReqId || team?.id !== wsId) return
      errorText = String(err.message || err).replace(/^Error invoking remote method '[^']+': Error: /, '')
    } finally {
      if (reqId === diffReqId) {
        loadingDiff = false
        paint()
      }
    }
  }

  async function refresh() {
    if (!team || team.kind === 'terminal' || !kin.gitStatus) return
    const reqId = ++statusReqId
    const wsId = team.id
    loadingStatus = true
    errorText = ''
    paint()
    try {
      const res = await kin.gitStatus(wsId)
      if (reqId !== statusReqId || team?.id !== wsId) return
      statusData = res
      const stillThere = selectedFile && statusData.files.find(f => f.path === selectedFile.path)
      selectedFile = stillThere || statusData.files[0] || null
      diffData = null
      loadingStatus = false
      paint()
      if (selectedFile) await selectFile(selectedFile)
    } catch (err) {
      if (reqId !== statusReqId || team?.id !== wsId) return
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
    backdrop.hidden = false
    el.hidden = false
    refresh()
  }

  function close() {
    statusReqId++
    diffReqId++
    if (drawer) drawer.hidden = true
    if (backdrop) backdrop.hidden = true
  }

  function toggle() {
    if (drawer && !drawer.hidden) close()
    else open()
  }

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && drawer && !drawer.hidden && !modal?.open && !$('#confirmDialog')?.open) {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }, true)

  window.kinGitDrawer = { open, close, toggle, refresh }
})()
