/**
 * `@tanyun/pstack-dsh` client module: the pstack models settings page.
 * Plain React elements only: no JSX, no bundler, no Harness Client package imports.
 */

window.__ModuleLoader__.load({
  id: '@tanyun/pstack-dsh',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo, useCallback, useRef } = React

    const API_BASE = '/pstack/api/models'
    const INHERIT = 'inherit-parent'

    const ROLE_ORDER = [
      'feature, refactoring',
      'bug-fix',
      'perf-issue',
      'hillclimb',
      'judgment and prose',
      'arena runners',
      'arena cross-judge pool',
      'swarm workers',
      'interrogate reviewers',
      'how explorer',
    ]
    const PANEL_ROLES = new Set(['arena runners', 'arena cross-judge pool', 'interrogate reviewers'])
    const SEAT_LIMITS = {
      'arena runners': 3,
      'arena cross-judge pool': 2,
      'interrogate reviewers': 3,
    }
    const EMPTY_CONFIG = { version: 2, profiles: {} }
    const RESERVED_PROFILE_NAMES = new Set(['__proto__', 'constructor', 'prototype'])
    const DRAFT_STORAGE_PREFIX = '@tanyun/pstack-dsh#models-draft:'
    const DRAFT_STORAGE_VERSION = 1

    function clone(value) {
      return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
    }

    /** Deterministic JSON text, so key order never fakes a pending edit. */
    function canonical(value) {
      if (value === undefined) return 'null'
      if (value === null || typeof value !== 'object') return JSON.stringify(value)
      if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
      const keys = Object.keys(value).filter(key => value[key] !== undefined).sort()
      return `{${keys.map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
    }

    function nextProfileName(profiles) {
      if (!Object.hasOwn(profiles, 'profile')) return 'profile'
      for (let count = 2; ; count++) {
        const name = `profile ${count}`
        if (!Object.hasOwn(profiles, name)) return name
      }
    }

    function profileNameIssue(name, profiles, current) {
      if (typeof name !== 'string' || name.trim() === '') return 'nameBlank'
      if (RESERVED_PROFILE_NAMES.has(name)) return 'nameReserved'
      if (name !== current && Object.hasOwn(profiles, name)) return 'nameDuplicate'
      return null
    }

    function withSwitchedProfile(draft, name) {
      return { ...draft, activeProfile: name }
    }

    function withNewProfile(draft, name) {
      return { ...draft, activeProfile: name, profiles: { ...draft.profiles, [name]: { routes: {} } } }
    }

    function withDuplicatedProfile(draft, name) {
      const source = draft.profiles[draft.activeProfile]
      if (source === undefined) return withNewProfile(draft, name)
      const copy = {}
      if (source.budget !== undefined) copy.budget = clone(source.budget)
      copy.routes = clone(source.routes ?? {})
      return { ...draft, activeProfile: name, profiles: { ...draft.profiles, [name]: copy } }
    }

    function withRenamedProfile(draft, name) {
      const old = draft.activeProfile
      if (old === undefined || old === name || !Object.hasOwn(draft.profiles, old)) return draft
      const profiles = Object.fromEntries(
        Object.keys(draft.profiles).map(key => [key === old ? name : key, draft.profiles[key]]),
      )
      return { ...draft, activeProfile: name, profiles }
    }

    function withDeletedProfile(draft) {
      const name = draft.activeProfile
      if (name === undefined || !Object.hasOwn(draft.profiles, name)) return draft
      const profiles = { ...draft.profiles }
      delete profiles[name]
      return { ...draft, activeProfile: undefined, profiles }
    }

    function isRouteObject(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value)
    }

    function replaceRoleValue(draft, role, replace) {
      const name = draft.activeProfile
      const profile = draft.profiles[name]
      if (profile === undefined) return draft
      const routes = { ...(profile.routes ?? {}) }
      const next = replace(routes[role])
      if (next === undefined) delete routes[role]
      else routes[role] = next
      return { ...draft, profiles: { ...draft.profiles, [name]: { ...profile, routes } } }
    }

    function editSeat(draft, role, seatIndex, value) {
      return replaceRoleValue(draft, role, current => {
        if (Array.isArray(current) && PANEL_ROLES.has(role)) {
          const seats = current.slice()
          seats[seatIndex] = value
          return seats
        }
        return value
      })
    }

    function addSeat(draft, role) {
      return replaceRoleValue(draft, role, current => {
        const seats = Array.isArray(current) && PANEL_ROLES.has(role) ? current.slice() : [current ?? INHERIT]
        if (seats.length >= (SEAT_LIMITS[role] ?? 1)) return current
        seats.push(INHERIT)
        return seats
      })
    }

    function removeSeat(draft, role, seatIndex) {
      return replaceRoleValue(draft, role, current => {
        const seats = Array.isArray(current) ? current.slice() : [current ?? INHERIT]
        seats.splice(seatIndex, 1)
        if (seats.length === 0) return undefined
        if (seats.length === 1) return seats[0]
        return seats
      })
    }

    function roleRows(role, value) {
      if (Array.isArray(value) && PANEL_ROLES.has(role) && value.length > 0) {
        return value.map((seat, index) => ({ seatIndex: index, value: seat, seatRow: true, removable: true }))
      }
      const first = Array.isArray(value) ? value[0] : value
      return [{ seatIndex: 0, value: first, seatRow: false, removable: false }]
    }

    function buildCatalog(routes) {
      const byProvider = new Map()
      const providers = []
      for (const route of Array.isArray(routes) ? routes : []) {
        if (typeof route?.provider !== 'string' || typeof route?.model !== 'string') continue
        if (!byProvider.has(route.provider)) {
          byProvider.set(route.provider, new Map())
          providers.push({ id: route.provider, name: route.providerName || route.provider })
        }
        byProvider.get(route.provider).set(route.model, route)
      }
      return { byProvider, providers }
    }

    function catalogEntry(catalog, providerId, modelId) {
      const models = catalog.byProvider.get(providerId)
      return models === undefined ? undefined : models.get(modelId)
    }

    function catalogModels(catalog, providerId) {
      const models = catalog.byProvider.get(providerId)
      return models === undefined ? [] : [...models.keys()]
    }

    function routeIssues(value, catalog) {
      if (value === undefined || value === INHERIT) return []
      if (!isRouteObject(value)) return ['invalidRoute']
      const providerId = typeof value.provider === 'string' ? value.provider : ''
      const modelId = typeof value.model === 'string' ? value.model : ''
      if (modelId === '') return ['modelMissing']
      if (value.reasoning_effort !== undefined
        && (typeof value.reasoning_effort !== 'string' || value.reasoning_effort === '')) {
        return ['invalidEffortValue']
      }
      const entry = catalogEntry(catalog, providerId, modelId)
      if (entry === undefined) return ['invalidRoute']
      const effort = typeof value.reasoning_effort === 'string' && value.reasoning_effort !== '' ? value.reasoning_effort : null
      if (effort !== null && !(Array.isArray(entry.efforts) && entry.efforts.includes(effort))) return ['invalidEffort']
      return []
    }

    /** Issues for every profile, because a save sends every profile. */
    function collectIssues(draft, catalog) {
      const byProfile = new Map()
      let hasBlankName = false
      const reservedNames = []
      if (draft === null || draft === undefined) return { byProfile, hasBlankName, reservedNames }
      for (const [name, profile] of Object.entries(draft.profiles ?? {})) {
        if (typeof name !== 'string' || name.trim() === '') hasBlankName = true
        if (RESERVED_PROFILE_NAMES.has(name)) reservedNames.push(name)
        if (!isRouteObject(profile)) continue
        const routes = profile.routes ?? {}
        const rows = []
        for (const role of ROLE_ORDER) {
          const value = routes[role]
          if (value === undefined || value === INHERIT) continue
          if (Array.isArray(value)) {
            if (!PANEL_ROLES.has(role) || value.length === 0) {
              rows.push({ role, seat: 0, codes: ['invalidShape'] })
            } else {
              if (value.length > (SEAT_LIMITS[role] ?? 1)) rows.push({ role, seat: 0, codes: ['seatLimit'] })
              value.forEach((seat, index) => {
                const codes = routeIssues(seat, catalog)
                if (codes.length > 0) rows.push({ role, seat: index, codes })
              })
            }
          } else {
            const codes = routeIssues(value, catalog)
            if (codes.length > 0) rows.push({ role, seat: 0, codes })
          }
        }
        if (rows.length > 0) byProfile.set(name, rows)
      }
      return { byProfile, hasBlankName, reservedNames }
    }

    /** Name every non-active profile that holds invalid routes, or null when none do. */
    function describeHiddenIssues(issues, activeProfile) {
      const parts = []
      for (const [name, rows] of issues.byProfile) {
        if (name === activeProfile) continue
        const roles = rows.map(row => row.seat > 0 ? `${row.role}, seat ${row.seat + 1}` : row.role)
        parts.push(`${name} (${roles.join(', ')})`)
      }
      return parts.length > 0 ? `${parts.join('; ')}.` : null
    }

    /** Save is blocked while a load or save runs, without a pending change or migration, or while any row or name is invalid, or a profile name is reserved. */
    function saveBlocked({ loading, saving, dirty, migration, activeIssues, hiddenIssues, blankName, reservedNames }) {
      return loading || saving || (!dirty && !migration)
        || activeIssues.length > 0 || hiddenIssues || blankName
        || reservedNames?.length > 0
    }

    /** True when the footer still claims a save for a draft the user has changed. */
    function staleSavedStatus(dirty, saveState) {
      return dirty && saveState?.kind === 'success'
    }

    function draftKey(path) {
      return `${DRAFT_STORAGE_PREFIX}${path}`
    }

    /** Storage can be missing or throw; draft persistence never breaks the page. */
    function draftStorage() {
      try {
        return window.sessionStorage ?? null
      } catch {
        return null
      }
    }

    function readStoredDraft(path) {
      const storage = draftStorage()
      if (storage === null || typeof path !== 'string') return null
      let raw
      try {
        raw = storage.getItem(draftKey(path))
      } catch {
        return null
      }
      if (raw === null || raw === undefined) return null
      let envelope = null
      try {
        envelope = JSON.parse(raw)
      } catch {
        envelope = null
      }
      const config = isRouteObject(envelope) && envelope.version === DRAFT_STORAGE_VERSION ? envelope.config : null
      if (isRouteObject(config)) return config
      removeStoredDraft(path)
      return null
    }

    function writeStoredDraft(path, draft) {
      const storage = draftStorage()
      if (storage === null || typeof path !== 'string') return
      try {
        storage.setItem(draftKey(path), JSON.stringify({ version: DRAFT_STORAGE_VERSION, config: draft }))
      } catch {
        // Storage that rejects the write still keeps the page editing.
      }
    }

    function removeStoredDraft(path) {
      const storage = draftStorage()
      if (storage === null || typeof path !== 'string') return
      try {
        storage.removeItem(draftKey(path))
      } catch {
        // A failed removal leaves a draft the next load revalidates.
      }
    }

    /** A keep-draft flag names one refresh id; only that refresh claims it. */
    function claimsKeepDraft(flagId, id) {
      if (flagId === null || flagId === undefined) return { keep: false, next: null }
      if (flagId !== id) return { keep: false, next: flagId }
      return { keep: true, next: null }
    }

    /**
     * The host control a click would leave this page through, or null. The
     * host reports no leave event: the row detail's crumb button unmounts
     * this page, a sidebar panel switch unmounts the whole main slot, and a
     * sidebar session row opens a session that replaces the main slot. A
     * control of this page, or a click on no control, is null.
     */
    function leavingControl(rootElement, target) {
      if (rootElement === null || rootElement === undefined) return null
      if (typeof target?.closest !== 'function' || typeof rootElement.contains !== 'function') return null
      if (rootElement.contains(target)) return null
      const control = target.closest('button, [role="tab"]')
      if (control !== null && control !== undefined) return control
      return leavingRow(target)
    }

    /**
     * The host row that opens a session, or null. The host renders session
     * rows and search rows as `div role="treeitem"` whose `onClick` opens
     * the session, so a click on the row or on a span inside it leaves this
     * page. A workspace row carries `data-row-key="workspace:…"` and only
     * folds its group, so it stays clickable. Key activation opens a row
     * only when the row itself holds focus, so key guards must compare the
     * row with the event target.
     */
    function leavingRow(target) {
      for (let element = target; element !== null && element !== undefined; element = parentOf(element)) {
        if (attributeOf(element, 'role') !== 'treeitem') continue
        if (String(attributeOf(element, 'data-row-key') ?? '').startsWith('workspace:')) continue
        return element
      }
      return null
    }

    function attributeOf(element, name) {
      return typeof element?.getAttribute === 'function' ? element.getAttribute(name) : null
    }

    function parentOf(element) {
      return element?.parentElement ?? element?.parentNode ?? element?.parent ?? null
    }

    /** A project missing from the registry moves the page to a live one, or to user scope. */
    function reconcileProject(project, scope, projects) {
      if (project === null || project === undefined) return undefined
      const list = Array.isArray(projects) ? projects : []
      if (list.some(entry => entry?.path === project)) return undefined
      return { project: list[0]?.path ?? null, scope: list.length === 0 && scope === 'project' ? 'user' : scope }
    }

    async function readResponse(response) {
      let body = null
      try {
        body = await response.json()
      } catch {
        body = null
      }
      if (!response.ok) {
        const error = isRouteObject(body) ? body.error : undefined
        throw {
          code: error?.code,
          message: typeof error?.message === 'string' && error.message !== '' ? error.message : `HTTP ${response.status}`,
          errors: Array.isArray(error?.errors) ? error.errors : [],
        }
      }
      return body
    }

    async function fetchModels(scope, project, session) {
      const params = new URLSearchParams({ scope })
      if (project !== null && project !== undefined) params.set('project', project)
      if (session !== null && session !== undefined) params.set('session', session)
      const response = await fetch(`${API_BASE}?${params}`, { cache: 'no-store' })
      return readResponse(response)
    }

    async function putModels(scope, project, session, config) {
      const response = await fetch(API_BASE, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          scope,
          project: scope === 'project' ? project : undefined,
          session: session ?? undefined,
          config,
        }),
      })
      return readResponse(response)
    }

    function formatError(error) {
      const message = typeof error?.message === 'string' ? error.message : String(error)
      const lines = [message]
      for (const item of Array.isArray(error?.errors) ? error.errors : []) {
        if (item === null || typeof item !== 'object') continue
      const place = typeof item.role === 'string'
          ? `${typeof item.profile === 'string' ? `${item.profile} · ` : ''}${item.role}`
            + (item.seat === undefined ? '' : ` (seat ${item.seat})`)
          : ''
        if (typeof item.message === 'string') lines.push(place !== '' ? `${place}: ${item.message}` : item.message)
      }
      return lines.join('\n')
    }

    const en = {
      summary: 'Choose the model routes pstack uses for each role.',
      loading: 'Loading…',
      loadFailed: 'Load failed:',
      reload: 'Reload',
      save: 'Save',
      saving: 'Saving…',
      saveSuccess: 'Saved.',
      saveFailed: 'Save failed:',
      saveConfirm: 'This file already exists. Overwrite it?',
      reloadConfirm: 'Discard unsaved changes and reload?',
      switchConfirm: 'Discard unsaved changes?',
      profileSwitchConfirm: 'Unsaved changes are kept. Switch profile?',
      scopeLabel: 'Scope',
      scopeProject: 'Project',
      scopeUser: 'User',
      projectLabel: 'Project',
      noProjects: 'No project is open.',
      noticeEnv: 'PSTACK_DSH_ROUTES wins over both files:',
      noticeShadowed: 'The project file wins for this project:',
      readFailed: 'The file could not be read:',
      version1Hint: 'This file uses version 1. The next save writes version 2.',
      shadowedTag: 'Shadowed',
      profilesLabel: 'Profiles',
      namePlaceholder: 'Profile name',
      newProfile: 'New',
      duplicateProfile: 'Duplicate',
      renameProfile: 'Rename',
      deleteProfile: 'Delete',
      nameBlank: 'Enter a profile name.',
      nameDuplicate: 'That name is already used.',
      nameReserved: 'That name is reserved.',
      nameReservedNotice: 'Rename or delete the reserved profile:',
      nameBlankNotice: 'A profile has a blank name. Rename it.',
      needProfile: 'Select a profile first.',
      activeProfile: 'Active',
      noActiveProfile: 'No profile is active',
      rolesLabel: 'Role routes',
      roleColumn: 'Role',
      providerColumn: 'Provider',
      modelColumn: 'Model',
      effortColumn: 'Effort',
      seatLabel: 'Seat',
      addSeat: 'Add seat',
      seatLimitTitle: 'The seat limit is reached.',
      removeSeat: 'Remove',
      modelPlaceholder: 'Select a model',
      modelMissing: 'Select a model for this route.',
      effortNone: 'Not set',
      invalidRoute: 'This route is not authorized.',
      invalidEffort: 'This effort is not offered.',
      invalidEffortValue: 'This effort must be a non-empty string.',
      invalidShape: 'This role must hold one route.',
      seatLimit: 'This panel holds too many seats.',
      hiddenInvalid: 'Another profile holds an invalid route:',
      filePathLabel: 'File',
      unsaved: 'Unsaved changes',
      draftRestored: 'An earlier draft of this file was restored.',
      applyHint: 'Saved changes apply on the next pstack skill load.',
    }

    const zh = {
      summary: '选择 pstack 每个角色使用的模型路由。',
      loading: '正在加载…',
      loadFailed: '加载失败：',
      reload: '重新加载',
      save: '保存',
      saving: '正在保存…',
      saveSuccess: '已保存。',
      saveFailed: '保存失败：',
      saveConfirm: '该文件已存在。要覆盖吗？',
      reloadConfirm: '放弃未保存的更改并重新加载？',
      switchConfirm: '放弃未保存的更改？',
      profileSwitchConfirm: '未保存的更改会保留。要切换预设吗？',
      scopeLabel: '范围',
      scopeProject: '项目',
      scopeUser: '用户',
      projectLabel: '项目',
      noProjects: '没有打开的项目。',
      noticeEnv: 'PSTACK_DSH_ROUTES 优先于这两个文件：',
      noticeShadowed: '此项目以项目文件为准：',
      readFailed: '无法读取该文件：',
      version1Hint: '该文件使用版本 1。下次保存将写入版本 2。',
      shadowedTag: '已被覆盖',
      profilesLabel: '预设',
      namePlaceholder: '预设名称',
      newProfile: '新建',
      duplicateProfile: '复制',
      renameProfile: '重命名',
      deleteProfile: '删除',
      nameBlank: '请输入预设名称。',
      nameDuplicate: '该名称已被使用。',
      nameReserved: '该名称是保留名称。',
      nameReservedNotice: '重命名或删除保留名称的预设：',
      nameBlankNotice: '有一个预设名称为空，请重命名。',
      needProfile: '请先选择一个预设。',
      activeProfile: '生效中',
      noActiveProfile: '没有生效的预设',
      rolesLabel: '角色路由',
      roleColumn: '角色',
      providerColumn: '提供商',
      modelColumn: '模型',
      effortColumn: '推理力度',
      seatLabel: '席位',
      addSeat: '添加席位',
      seatLimitTitle: '席位已达上限。',
      removeSeat: '移除',
      modelPlaceholder: '选择模型',
      modelMissing: '请为该路由选择模型。',
      effortNone: '未设置',
      invalidRoute: '该路由未获授权。',
      invalidEffort: '该推理力度不可用。',
      invalidEffortValue: '该推理力度必须是非空字符串。',
      invalidShape: '该角色只能持有一个路由。',
      seatLimit: '该角色的席位过多。',
      hiddenInvalid: '另一个预设包含无效路由：',
      filePathLabel: '文件',
      unsaved: '有未保存的更改',
      draftRestored: '已恢复该文件的早期草稿。',
      applyHint: '保存的更改在下次加载 pstack 技能时生效。',
    }

    const CSS = `
.pstack-models-root{display:flex;flex-direction:column;}
.pstack-models-status{margin:0 0 12px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-statusError{color:var(--dsw-alias-label-error);}
.pstack-models-statusSuccess{color:var(--dsw-alias-state-business-primary);}
.pstack-models-notices{display:flex;flex-direction:column;gap:4px;margin:0 0 12px;}
.pstack-models-notice{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-noticeError{color:var(--dsw-alias-state-error-primary);}
.pstack-models-scopeRow{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:12px 0;}
.pstack-models-scopeGroup{display:inline-flex;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);overflow:hidden;}
.pstack-models-scopeButton{appearance:none;border:0;padding:5px 12px;font:inherit;font-size:13px;line-height:1.5;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);cursor:pointer;}
.pstack-models-scopeButton + .pstack-models-scopeButton{border-left:0.5px solid var(--dsw-alias-border-l4);}
.pstack-models-scopeButton[aria-pressed='true']{background:var(--dsw-alias-bg-layer-4);color:var(--dsw-alias-label-primary);font-weight:500;}
.pstack-models-scopeButton:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px;}
.pstack-models-scopeButton:disabled{cursor:default;opacity:0.4;}
.pstack-models-projectLabel{display:inline-flex;align-items:center;gap:8px;min-width:0;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary);}
.pstack-models-projectLabel .pstack-models-select{width:auto;max-width:240px;}
.pstack-models-noProjects{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-editors{margin:0;padding:0;border:0;min-width:0;}
.pstack-models-section{padding:12px 0;border-top:0.5px solid var(--dsw-alias-border-l2);}
.pstack-models-sectionLabel{display:flex;align-items:center;gap:8px;margin:0 0 8px;font-size:13px;font-weight:500;line-height:1.5;color:var(--dsw-alias-label-primary);}
.pstack-models-tag{display:inline-flex;align-items:center;padding:1px 6px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm);font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);}
.pstack-models-tagError{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);}
.pstack-models-profiles{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 8px;}
.pstack-models-profile{display:inline-flex;align-items:center;gap:6px;max-width:100%;min-width:0;padding:5px 10px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);font:inherit;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary);cursor:pointer;}
.pstack-models-profileActive{background:var(--dsw-alias-bg-layer-4);font-weight:500;}
.pstack-models-profile:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.pstack-models-profile:disabled{opacity:0.4;cursor:default;}
.pstack-models-profileName{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.pstack-models-dot{color:var(--dsw-alias-state-business-primary);}
.pstack-models-noActive{margin:0 0 8px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);}
.pstack-models-nameRow{display:flex;flex-wrap:wrap;gap:8px;}
.pstack-models-input,.pstack-models-select{height:34px;padding:0 12px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);font:inherit;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary);}
.pstack-models-input{flex:1 1 180px;min-width:0;}
.pstack-models-select{width:100%;min-width:0;}
.pstack-models-input:focus-visible,.pstack-models-select:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary);}
.pstack-models-input:disabled,.pstack-models-select:disabled{color:var(--dsw-alias-label-tertiary);cursor:default;}
.pstack-models-button{appearance:none;height:34px;padding:5px 12px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);font:inherit;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary);cursor:pointer;}
.pstack-models-button:disabled{opacity:0.4;cursor:default;}
.pstack-models-button:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
@media (hover:hover){
  .pstack-models-button:not(:disabled):not(.pstack-models-buttonPrimary):hover{background:var(--dsw-alias-bg-layer-4);}
  .pstack-models-profile:not(:disabled):hover{background:var(--dsw-alias-bg-layer-4);}
}
.pstack-models-buttonPrimary{border-color:transparent;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3);}
.pstack-models-buttonSmall{height:28px;padding:3px 10px;font-size:12px;}
.pstack-models-nameIssue{margin:6px 0 0;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-error-primary);}
.pstack-models-roles{container-type:inline-size;display:flex;flex-direction:column;}
.pstack-models-rowHead{display:grid;grid-template-columns:minmax(130px,1.1fr) minmax(110px,1fr) minmax(110px,1fr) minmax(90px,1fr) max-content;gap:6px 8px;align-items:center;padding:0 0 8px;}
.pstack-models-headCell{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-row{display:grid;grid-template-columns:minmax(130px,1.1fr) minmax(110px,1fr) minmax(110px,1fr) minmax(90px,1fr) max-content;gap:6px 8px;align-items:center;padding:8px 0;border-top:0.5px solid var(--dsw-alias-border-l2);}
.pstack-models-cell{min-width:0;}
.pstack-models-cellRole{min-width:0;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary);}
.pstack-models-cellSeat{font-size:12px;color:var(--dsw-alias-label-secondary);}
.pstack-models-actions{display:flex;justify-content:flex-end;gap:6px;}
.pstack-models-rowIssues{grid-column:1 / -1;display:flex;flex-wrap:wrap;gap:4px;}
@container (max-width:640px){
  .pstack-models-rowHead{display:none;}
  .pstack-models-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;}
  .pstack-models-cellRole{flex:1 1 auto;}
  .pstack-models-actions{flex:0 0 auto;}
  .pstack-models-cell{flex:1 1 140px;}
  .pstack-models-rowIssues{flex:1 1 100%;}
}
.pstack-models-footer{display:flex;flex-direction:column;gap:8px;padding-top:16px;border-top:0.5px solid var(--dsw-alias-border-l2);}
.pstack-models-pathBox{display:flex;align-items:baseline;gap:8px;min-width:0;}
.pstack-models-pathLabel{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);}
.pstack-models-path{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-footerRow{display:flex;flex-wrap:wrap;align-items:center;gap:8px;}
.pstack-models-footerStatus{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;}
.pstack-models-statusLine{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-unsaved{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);}
.pstack-models-applyHint{margin:12px 0 0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-srOnly{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0;}
`

    /** The session the main view retains, or null; the host's global seat reports it. */
    function selectMainViewSession(state) {
      for (const session of Object.values(state?.byId ?? {})) {
        if ((session?.retainedBy?.mainView ?? 0) > 0 && typeof session?.id === 'string') return session.id
      }
      return null
    }

    function ModelsPage(props) {
      const { t, view, useSessions } = props
      const sessionId = typeof useSessions === 'function' ? useSessions(selectMainViewSession) : null
      if (view === 'summary') return t('summary')
      return h(ModelsForm, { t, sessionId })
    }

    function ModelsForm({ t, sessionId }) {
      const [scope, setScope] = useState('user')
      const [project, setProject] = useState(null)
      const [data, setData] = useState(null)
      const [draft, setDraft] = useState(null)
      const [loadError, setLoadError] = useState(null)
      const [loading, setLoading] = useState(true)
      const [nameDraft, setNameDraft] = useState('')
      const [nameIssue, setNameIssue] = useState(null)
      const [saveState, setSaveState] = useState(null)
      const [selectReset, setSelectReset] = useState(0)
      const [restored, setRestored] = useState(false)
      const sequence = useRef(0)
      const bootstrapped = useRef(false)
      const loadedQuery = useRef(null)
      const keepDraftFor = useRef(null)
      const pageRoot = useRef(null)

      function keepDraftOnNextRefresh() {
        keepDraftFor.current = sequence.current + 1
      }

      const catalog = useMemo(() => buildCatalog(data?.routes), [data])
      const base = data?.config ?? EMPTY_CONFIG
      const dirty = draft !== null && canonical(draft) !== canonical(base)
      const activeProfile = draft !== null
        && typeof draft.activeProfile === 'string'
        && Object.hasOwn(draft.profiles ?? {}, draft.activeProfile)
        ? draft.activeProfile
        : null
      const activeRoutes = activeProfile !== null ? draft.profiles[activeProfile].routes ?? {} : {}
      const issues = useMemo(() => collectIssues(draft, catalog), [draft, catalog])
      const activeRows = activeProfile !== null ? issues.byProfile.get(activeProfile) ?? [] : []
      const hiddenIssues = [...issues.byProfile.keys()].some(name => name !== activeProfile)
      const hiddenDescription = describeHiddenIssues(issues, activeProfile)
      const saving = saveState !== null && saveState.kind === 'saving'
      const busy = loading || saving
      const saveDisabled = saveBlocked({
        loading,
        saving,
        dirty,
        migration: data?.sourceVersion === 1,
        activeIssues: activeRows,
        hiddenIssues,
        blankName: issues.hasBlankName,
        reservedNames: issues.reservedNames,
      })

      /** Every draft change stores at once, so an unmount cannot outrun a passive effect. */
      function updateDraft(next) {
        if (canonical(next) !== canonical(base)) writeStoredDraft(data.path, next)
        else removeStoredDraft(data.path)
        setDraft(next)
      }

      const refresh = useCallback(async () => {
        const id = sequence.current + 1
        sequence.current = id
        const { keep, next } = claimsKeepDraft(keepDraftFor.current, id)
        keepDraftFor.current = next
        setLoading(true)
        setLoadError(null)
        try {
          const body = await fetchModels(scope, project, sessionId)
          if (id !== sequence.current) return
          const change = reconcileProject(project, scope, body.projects)
          if (change !== undefined) {
            if (keep) keepDraftOnNextRefresh()
            setProject(change.project)
            setScope(change.scope)
            return
          }
          setData(body)
          loadedQuery.current = { scope, project }
          if (!keep) {
            const loaded = body.config ?? EMPTY_CONFIG
            const stored = readStoredDraft(body.path)
            if (stored !== null && canonical(stored) !== canonical(loaded)) {
              setDraft(stored)
              setNameDraft(nextProfileName(stored.profiles ?? {}))
              setRestored(true)
            } else {
              if (stored !== null) removeStoredDraft(body.path)
              setDraft(clone(loaded))
              setNameDraft(nextProfileName(loaded.profiles ?? {}))
              setRestored(false)
            }
            setNameIssue(null)
          }
          setSaveState(null)
          if (!bootstrapped.current) {
            bootstrapped.current = true
            const first = Array.isArray(body.projects) && body.projects.length > 0 ? body.projects[0] : undefined
            if (scope === 'user' && project === null && typeof first?.path === 'string') {
              setProject(first.path)
              if (body.effective?.scope === 'project') setScope('project')
            }
          }
        } catch (error) {
          if (id !== sequence.current) return
          setLoadError(error)
          if (keep) return
          if (loadedQuery.current !== null) {
            const previous = loadedQuery.current
            setScope(previous.scope)
            setProject(previous.project)
          }
        } finally {
          if (id === sequence.current) setLoading(false)
        }
      }, [scope, project, sessionId])

      const lastSessionId = useRef(sessionId)
      useEffect(() => {
        if (sessionId === lastSessionId.current) return
        lastSessionId.current = sessionId
        if (dirty) keepDraftOnNextRefresh()
      }, [sessionId])

      useEffect(() => { void refresh() }, [refresh])

      useEffect(() => {
        if (!dirty) return undefined
        const warn = event => {
          event.preventDefault()
          event.returnValue = ''
        }
        window.addEventListener('beforeunload', warn)
        return () => window.removeEventListener('beforeunload', warn)
      }, [dirty])

      // Host navigation unmounts this page without beforeunload: the row
      // detail's Back control, a sidebar panel switch, and a sidebar session
      // row. A session row opens on click, or on Enter or Space with no
      // modifiers through its own keydown handler, with no click event. Stop
      // each event in the capture phase, before the host's handlers run.
      useEffect(() => {
        if (!dirty) return undefined
        const stop = event => {
          if (typeof event?.preventDefault === 'function') event.preventDefault()
          if (typeof event?.stopPropagation === 'function') event.stopPropagation()
        }
        const onClick = event => {
          if (leavingControl(pageRoot.current, event?.target) === null) return
          if (window.confirm(t('switchConfirm'))) return
          stop(event)
        }
        const onKeydown = event => {
          if (leavingRow(event?.target) !== event?.target) return
          if (event?.key !== 'Enter' && event?.key !== ' ') return
          if (event?.altKey || event?.ctrlKey || event?.metaKey || event?.shiftKey) return
          if (window.confirm(t('switchConfirm'))) return
          stop(event)
        }
        document.addEventListener('click', onClick, true)
        document.addEventListener('keydown', onKeydown, true)
        return () => {
          document.removeEventListener('click', onClick, true)
          document.removeEventListener('keydown', onKeydown, true)
        }
      }, [dirty, t])

      useEffect(() => {
        if (staleSavedStatus(dirty, saveState)) setSaveState(null)
      }, [dirty, saveState])

      useEffect(() => {
        if (!dirty) setRestored(false)
      }, [dirty])

      function confirmDiscard() {
        return !dirty || window.confirm(t('switchConfirm'))
      }

      function onScopeChange(next) {
        if (next === scope || saving) return
        if (!confirmDiscard()) return
        if (dirty) removeStoredDraft(data.path)
        setSaveState(null)
        setScope(next)
      }

      // In user scope the project only feeds shadowedBy, so the file and the draft stay.
      function onProjectChange(next) {
        if (next === project || saving) return
        if (scope === 'user') {
          keepDraftOnNextRefresh()
        } else {
          if (!confirmDiscard()) {
            setSelectReset(count => count + 1)
            return
          }
          if (dirty) removeStoredDraft(data.path)
        }
        setSaveState(null)
        setProject(next)
      }

      function onSelectProfile(name) {
        if (name === activeProfile) return
        if (dirty && !window.confirm(t('profileSwitchConfirm'))) return
        updateDraft(withSwitchedProfile(draft, name))
      }

      function onNameDraft(value) {
        setNameDraft(value)
        setNameIssue(null)
      }

      function onNew() {
        const name = nameDraft.trim()
        const issue = profileNameIssue(name, draft.profiles)
        if (issue !== null) {
          setNameIssue(issue)
          return
        }
        const next = withNewProfile(draft, name)
        updateDraft(next)
        setNameDraft(nextProfileName(next.profiles))
        setNameIssue(null)
      }

      function onDuplicate() {
        if (activeProfile === null) return
        const name = nameDraft.trim()
        const issue = profileNameIssue(name, draft.profiles)
        if (issue !== null) {
          setNameIssue(issue)
          return
        }
        const next = withDuplicatedProfile(draft, name)
        updateDraft(next)
        setNameDraft(nextProfileName(next.profiles))
        setNameIssue(null)
      }

      function onRename() {
        if (activeProfile === null) return
        const name = nameDraft.trim()
        const issue = profileNameIssue(name, draft.profiles, activeProfile)
        if (issue !== null) {
          setNameIssue(issue)
          return
        }
        const next = withRenamedProfile(draft, name)
        updateDraft(next)
        setNameDraft(nextProfileName(next.profiles))
        setNameIssue(null)
      }

      function onDelete() {
        if (activeProfile === null) return
        const next = withDeletedProfile(draft)
        updateDraft(next)
        setNameDraft(nextProfileName(next.profiles))
        setNameIssue(null)
      }

      function rowValueOf(role, seatIndex) {
        const value = activeRoutes[role]
        if (Array.isArray(value)) return value[seatIndex]
        return value
      }

      function onProvider(role, row, providerId) {
        const value = providerId === INHERIT ? (row.seatRow ? INHERIT : undefined) : { provider: providerId }
        updateDraft(editSeat(draft, role, row.seatIndex, value))
      }

      function onModel(role, row, modelId) {
        const current = rowValueOf(role, row.seatIndex)
        if (!isRouteObject(current) || typeof current.provider !== 'string' || modelId === '') return
        const entry = catalogEntry(catalog, current.provider, modelId)
        const route = { provider: current.provider, model: modelId }
        if (entry?.defaultEffort) route.reasoning_effort = entry.defaultEffort
        updateDraft(editSeat(draft, role, row.seatIndex, route))
      }

      function onEffort(role, row, effortId) {
        const current = rowValueOf(role, row.seatIndex)
        if (!isRouteObject(current) || typeof current.provider !== 'string' || typeof current.model !== 'string') return
        const route = { provider: current.provider, model: current.model }
        if (effortId !== '') route.reasoning_effort = effortId
        updateDraft(editSeat(draft, role, row.seatIndex, route))
      }

      function onAddSeat(role) {
        updateDraft(addSeat(draft, role))
      }

      function onRemoveSeat(role, row) {
        updateDraft(removeSeat(draft, role, row.seatIndex))
      }

      async function fileExistsNow() {
        try {
          const body = await fetchModels(scope, project, sessionId)
          return body?.exists === true
        } catch {
          return data?.exists === true
        }
      }

      async function onSave() {
        if (saveDisabled) return
        setSaveState({ kind: 'saving' })
        try {
          if (await fileExistsNow() && !window.confirm(t('saveConfirm'))) {
            setSaveState(null)
            return
          }
          const body = await putModels(scope, project, sessionId, draft)
          const config = body?.config ?? clone(draft)
          removeStoredDraft(data.path)
          setData(previous => previous === null
            ? previous
            : { ...previous, path: body?.path ?? previous.path, config, exists: true, error: null, sourceVersion: 2 })
          setDraft(clone(config))
          setSaveState({ kind: 'success' })
        } catch (error) {
          setSaveState({ kind: 'error', text: formatError(error) })
        }
      }

      async function onReload() {
        if (loading || saving) return
        if (dirty) {
          if (!window.confirm(t('reloadConfirm'))) return
          removeStoredDraft(data.path)
        }
        await refresh()
      }

      if (data === null) {
        return h('div', { className: 'pstack-models-root' },
          h('style', null, CSS),
          h(StatusLine, { t, loading, loadError }),
          loadError !== null
            ? h('button', { type: 'button', className: 'pstack-models-button', onClick: () => { void refresh() } }, t('reload'))
            : null)
      }

      return h('div', { className: 'pstack-models-root', ref: pageRoot },
        h('style', null, CSS),
        h(ScopeBar, { t, scope, project, projects: data.projects ?? [], selectReset, busy, onScopeChange, onProjectChange }),
        loading || loadError !== null ? h(StatusLine, { t, loading, loadError }) : null,
        h(Notices, { t, data }),
        restored && dirty
          ? h('div', { className: 'pstack-models-notices' },
              h('p', { className: 'pstack-models-notice', role: 'status' }, t('draftRestored')))
          : null,
        h('fieldset', { className: 'pstack-models-editors', disabled: busy },
          h(ProfileSection, {
            t, draft, activeProfile, shadowed: data.shadowedBy, nameDraft, nameIssue, busy,
            onSelectProfile, onNew, onDuplicate, onRename, onDelete, onNameDraft,
          }),
          h(RolesTable, {
            t, catalog, routes: activeRoutes, active: activeProfile, rows: activeRows, busy,
            onProvider, onModel, onEffort, onAddSeat, onRemoveSeat,
          })),
        hiddenDescription !== null
          ? h('p', { className: 'pstack-models-notice' }, `${t('hiddenInvalid')} ${hiddenDescription}`)
          : null,
        issues.hasBlankName
          ? h('p', { className: 'pstack-models-notice pstack-models-noticeError' }, t('nameBlankNotice'))
          : null,
        issues.reservedNames.length > 0
          ? h('p', { className: 'pstack-models-notice pstack-models-noticeError' }, `${t('nameReservedNotice')} ${issues.reservedNames.join(', ')}`)
          : null,
        h(FooterBar, { t, path: data.path, dirty, loading, saving, saveState, saveBlocked: saveDisabled, onSave, onReload }),
        h('p', { className: 'pstack-models-applyHint' }, t('applyHint')))
    }

    function StatusLine({ t, loading, loadError }) {
      if (loadError !== null) {
        return h('p', { className: 'pstack-models-status pstack-models-statusError', role: 'alert' },
          `${t('loadFailed')} ${formatError(loadError)}`)
      }
      if (loading) {
        return h('p', { className: 'pstack-models-status', role: 'status' }, t('loading'))
      }
      return null
    }

    function ScopeBar({ t, scope, project, projects, selectReset, busy, onScopeChange, onProjectChange }) {
      return h('div', { className: 'pstack-models-scopeRow' },
        h('div', { className: 'pstack-models-scopeGroup', role: 'group', 'aria-label': t('scopeLabel') },
          h('button', {
            type: 'button',
            className: 'pstack-models-scopeButton',
            'aria-pressed': scope === 'project',
            disabled: busy || projects.length === 0,
            title: projects.length === 0 ? t('noProjects') : undefined,
            onClick: () => onScopeChange('project'),
          }, t('scopeProject')),
          h('button', {
            type: 'button',
            className: 'pstack-models-scopeButton',
            'aria-pressed': scope === 'user',
            disabled: busy,
            onClick: () => onScopeChange('user'),
          }, t('scopeUser'))),
        projects.length > 0
          ? h('label', { className: 'pstack-models-projectLabel' },
              t('projectLabel'),
              h('select', {
                key: selectReset,
                className: 'pstack-models-select',
                value: project ?? '',
                disabled: busy,
                onChange: event => onProjectChange(event.target.value),
              }, projects.map(entry =>
                h('option', { key: entry.path, value: entry.path }, entry.title || entry.path))))
          : h('span', { className: 'pstack-models-noProjects' }, t('noProjects')))
    }

    function Notices({ t, data }) {
      const items = []
      if (data.envOverride) {
        items.push(h('p', { key: 'env', className: 'pstack-models-notice' }, `${t('noticeEnv')} ${data.envOverride}`))
      }
      if (data.shadowedBy) {
        items.push(h('p', { key: 'shadowed', className: 'pstack-models-notice' }, `${t('noticeShadowed')} ${data.shadowedBy}`))
      }
      if (data.exists === true && data.config === null && data.error) {
        items.push(h('p', { key: 'read', className: 'pstack-models-notice pstack-models-noticeError' }, `${t('readFailed')} ${data.error}`))
      }
      if (data.sourceVersion === 1) {
        items.push(h('p', { key: 'version1', className: 'pstack-models-notice' }, t('version1Hint')))
      }
      if (items.length === 0) return null
      return h('div', { className: 'pstack-models-notices' }, items)
    }

    function ProfileSection({ t, draft, activeProfile, shadowed, nameDraft, nameIssue, busy, onSelectProfile, onNew, onDuplicate, onRename, onDelete, onNameDraft }) {
      const entries = Object.entries(draft?.profiles ?? {})
      const noTarget = activeProfile === null
      const targetHint = noTarget ? t('needProfile') : undefined
      return h('section', { className: 'pstack-models-section' },
        h('div', { className: 'pstack-models-sectionLabel' },
          h('span', null, t('profilesLabel')),
          shadowed ? h('span', { className: 'pstack-models-tag' }, t('shadowedTag')) : null),
        noTarget ? h('p', { className: 'pstack-models-noActive' }, t('noActiveProfile')) : null,
        h('div', { className: 'pstack-models-profiles' },
          entries.map(([name]) => h('button', {
            key: name,
            type: 'button',
            className: name === activeProfile ? 'pstack-models-profile pstack-models-profileActive' : 'pstack-models-profile',
            'aria-pressed': name === activeProfile,
            disabled: busy,
            onClick: () => onSelectProfile(name),
          },
            name === activeProfile
              ? [h('span', { key: 'dot', className: 'pstack-models-dot', 'aria-hidden': true }, '●'),
                h('span', { key: 'name', className: 'pstack-models-profileName' }, name),
                h('span', { key: 'active', className: 'pstack-models-srOnly' }, t('activeProfile'))]
              : h('span', { className: 'pstack-models-profileName' }, name)))),
        h('div', { className: 'pstack-models-nameRow' },
          h('input', {
            className: 'pstack-models-input',
            value: nameDraft,
            placeholder: t('namePlaceholder'),
            'aria-label': t('namePlaceholder'),
            disabled: busy,
            onChange: event => onNameDraft(event.target.value),
          }),
          h('button', { type: 'button', className: 'pstack-models-button', disabled: busy, onClick: onNew }, t('newProfile')),
          h('button', { type: 'button', className: 'pstack-models-button', disabled: noTarget || busy, title: targetHint, onClick: onDuplicate }, t('duplicateProfile')),
          h('button', { type: 'button', className: 'pstack-models-button', disabled: noTarget || busy, title: targetHint, onClick: onRename }, t('renameProfile')),
          h('button', { type: 'button', className: 'pstack-models-button', disabled: noTarget || busy, title: targetHint, onClick: onDelete }, t('deleteProfile'))),
        nameIssue !== null
          ? h('p', { className: 'pstack-models-nameIssue', role: 'alert' }, t(nameIssue))
          : null)
    }

    function RolesTable({ t, catalog, routes, active, rows, busy, onProvider, onModel, onEffort, onAddSeat, onRemoveSeat }) {
      const issueByKey = new Map(rows.map(row => [`${row.role}\u0000${row.seat}`, row.codes]))
      const body = []
      if (active !== null) {
        for (const role of ROLE_ORDER) {
          const value = routes[role]
          const seats = roleRows(role, value)
          const seatCount = Array.isArray(value) ? value.length : 1
          const limit = SEAT_LIMITS[role] ?? 1
          for (const row of seats) {
            body.push(h(RoleRow, {
              key: `${role}\u0000${row.seatIndex}`,
              t, catalog, role, row,
              first: row.seatIndex === 0,
              addSeat: row.seatIndex === 0 && PANEL_ROLES.has(role),
              addSeatDisabled: seatCount >= limit,
              removable: row.removable,
              busy,
              codes: issueByKey.get(`${role}\u0000${row.seatIndex}`) ?? [],
              onProvider, onModel, onEffort, onAddSeat, onRemoveSeat,
            }))
          }
        }
      }
      return h('section', { className: 'pstack-models-section' },
        h('div', { className: 'pstack-models-sectionLabel' }, t('rolesLabel')),
        h('div', { className: 'pstack-models-roles' },
          h('div', { className: 'pstack-models-rowHead' },
            h('div', { className: 'pstack-models-headCell' }, t('roleColumn')),
            h('div', { className: 'pstack-models-headCell' }, t('providerColumn')),
            h('div', { className: 'pstack-models-headCell' }, t('modelColumn')),
            h('div', { className: 'pstack-models-headCell' }, t('effortColumn')),
            h('div', { className: 'pstack-models-headCell' })),
          body))
    }

    function RoleRow({ t, catalog, role, row, first, addSeat, addSeatDisabled, removable, busy, codes, onProvider, onModel, onEffort, onAddSeat, onRemoveSeat }) {
      const label = first ? role : `${t('seatLabel')} ${row.seatIndex + 1}`
      const route = isRouteObject(row.value) ? row.value : null
      const providerId = route !== null
        ? typeof route.provider === 'string' ? route.provider : ''
        : INHERIT
      const modelId = route !== null && typeof route.model === 'string' ? route.model : ''
      const effortId = route !== null && typeof route.reasoning_effort === 'string' && route.reasoning_effort !== ''
        ? route.reasoning_effort
        : ''
      const providerChosen = providerId !== INHERIT && providerId !== ''
      const modelChosen = providerChosen && modelId !== ''
      const entry = modelChosen ? catalogEntry(catalog, providerId, modelId) : undefined
      const efforts = entry !== undefined && Array.isArray(entry.efforts) ? entry.efforts : []
      const models = providerChosen ? catalogModels(catalog, providerId) : []

      const providerOptions = [h('option', { key: INHERIT, value: INHERIT }, INHERIT)]
      if (providerId === '') providerOptions.push(h('option', { key: 'blank', value: '' }, ''))
      for (const provider of catalog.providers) {
        providerOptions.push(h('option', { key: provider.id, value: provider.id }, provider.name))
      }
      if (providerChosen && !catalog.byProvider.has(providerId)) {
        providerOptions.push(h('option', { key: `unknown-${providerId}`, value: providerId }, providerId))
      }

      const modelOptions = [h('option', { key: 'none', value: '', disabled: true }, t('modelPlaceholder'))]
      for (const model of models) {
        modelOptions.push(h('option', { key: model, value: model }, model))
      }
      if (modelChosen && entry === undefined) {
        modelOptions.push(h('option', { key: `unknown-${modelId}`, value: modelId }, modelId))
      }

      const effortOptions = [h('option', { key: 'none', value: '' }, t('effortNone'))]
      for (const effort of efforts) {
        effortOptions.push(h('option', { key: effort, value: effort }, effort))
      }
      if (effortId !== '' && !efforts.includes(effortId)) {
        effortOptions.push(h('option', { key: `unknown-${effortId}`, value: effortId }, effortId))
      }

      return h('div', { className: 'pstack-models-row' },
        h('div', { className: first ? 'pstack-models-cellRole' : 'pstack-models-cellRole pstack-models-cellSeat' }, label),
        h('div', { className: 'pstack-models-cell' },
          h('select', {
            className: 'pstack-models-select',
            value: providerId,
            disabled: busy,
            'aria-label': `${label}: ${t('providerColumn')}`,
            onChange: event => onProvider(role, row, event.target.value),
          }, providerOptions)),
        h('div', { className: 'pstack-models-cell' },
          h('select', {
            className: 'pstack-models-select',
            value: modelId,
            disabled: !providerChosen || busy,
            'aria-label': `${label}: ${t('modelColumn')}`,
            onChange: event => onModel(role, row, event.target.value),
          }, modelOptions)),
        h('div', { className: 'pstack-models-cell' },
          h('select', {
            className: 'pstack-models-select',
            value: effortId,
            disabled: !modelChosen || busy,
            'aria-label': `${label}: ${t('effortColumn')}`,
            onChange: event => onEffort(role, row, event.target.value),
          }, effortOptions)),
        h('div', { className: 'pstack-models-actions' },
          addSeat
            ? h('button', {
                type: 'button',
                className: 'pstack-models-button pstack-models-buttonSmall',
                disabled: addSeatDisabled || busy,
                title: addSeatDisabled ? t('seatLimitTitle') : undefined,
                onClick: () => onAddSeat(role),
              }, t('addSeat'))
            : null,
          removable
            ? h('button', {
                type: 'button',
                className: 'pstack-models-button pstack-models-buttonSmall',
                disabled: busy,
                onClick: () => onRemoveSeat(role, row),
              }, t('removeSeat'))
            : null),
        codes.length > 0
          ? h('div', { className: 'pstack-models-rowIssues' },
              codes.map(code => h('span', { key: code, className: 'pstack-models-tag pstack-models-tagError' }, t(code))))
          : null)
    }

    function FooterBar({ t, path, dirty, loading, saving, saveState, saveBlocked, onSave, onReload }) {
      let status = null
      let statusClass = 'pstack-models-statusLine'
      let statusRole = 'status'
      if (saveState !== null) {
        if (saveState.kind === 'saving') status = t('saving')
        else if (saveState.kind === 'success') {
          status = t('saveSuccess')
          statusClass += ' pstack-models-statusSuccess'
        } else if (saveState.kind === 'error') {
          status = `${t('saveFailed')} ${saveState.text}`
          statusClass += ' pstack-models-statusError'
          statusRole = 'alert'
        }
      }
      return h('div', { className: 'pstack-models-footer' },
        h('div', { className: 'pstack-models-pathBox' },
          h('span', { className: 'pstack-models-pathLabel' }, t('filePathLabel')),
          h('span', { className: 'pstack-models-path', title: path }, path)),
        h('div', { className: 'pstack-models-footerRow' },
          h('div', { className: 'pstack-models-footerStatus' },
            status !== null ? h('p', { className: statusClass, role: statusRole }, status) : null,
            dirty ? h('p', { className: 'pstack-models-unsaved' }, `● ${t('unsaved')}`) : null),
          h('button', {
            type: 'button',
            className: 'pstack-models-button',
            disabled: loading || saving,
            onClick: () => { void onReload() },
          }, t('reload')),
          h('button', {
            type: 'button',
            className: 'pstack-models-button pstack-models-buttonPrimary',
            disabled: saveBlocked,
            onClick: () => { void onSave() },
          }, saving ? t('saving') : t('save'))))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register('pstack.models', { en, zh }))
        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: '@tanyun/pstack-dsh#pstack-dsh',
          locale: 'pstack.models',
        }, ModelsPage))
      },
      helpers: {
        ROLE_ORDER,
        PANEL_ROLES,
        SEAT_LIMITS,
        EMPTY_CONFIG,
        canonical,
        clone,
        nextProfileName,
        profileNameIssue,
        withSwitchedProfile,
        withNewProfile,
        withDuplicatedProfile,
        withRenamedProfile,
        withDeletedProfile,
        roleRows,
        editSeat,
        addSeat,
        removeSeat,
        buildCatalog,
        catalogEntry,
        catalogModels,
        routeIssues,
        collectIssues,
        describeHiddenIssues,
        saveBlocked,
        claimsKeepDraft,
        reconcileProject,
        leavingControl,
        staleSavedStatus,
      },
    }
  },
})
