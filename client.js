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
    const SESSION_OPTIONS_API = '/pstack/api/session-options'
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
    const ROLE_LABELS = {
      'feature, refactoring': 'roleFeatureRefactoring',
      'bug-fix': 'roleBugFix',
      'perf-issue': 'rolePerfIssue',
      'hillclimb': 'roleHillclimb',
      'judgment and prose': 'roleJudgmentProse',
      'swarm workers': 'roleSwarmWorkers',
      'how explorer': 'roleHowExplorer',
      'arena runners': 'roleArenaRunners',
      'arena cross-judge pool': 'roleArenaCrossJudge',
      'interrogate reviewers': 'roleInterrogateReviewers',
    }
    const ROLE_GROUPS = [
      { title: 'groupCore', hint: 'groupCoreHint', roles: ['feature, refactoring', 'bug-fix', 'perf-issue', 'hillclimb'] },
      { title: 'groupJudgment', hint: 'groupJudgmentHint', roles: ['judgment and prose', 'swarm workers', 'how explorer'] },
      { title: 'groupPanel', hint: 'groupPanelHint', roles: ['arena runners', 'arena cross-judge pool', 'interrogate reviewers'] },
    ]
    const EMPTY_CONFIG = { version: 2, profiles: {} }
    // `off` and `status` are the `/pstack-profile` keywords, so the command cannot pick them as names.
    const RESERVED_PROFILE_NAMES = new Set(['__proto__', 'constructor', 'prototype', 'off', 'status'])
    // <option> value of the no-active-profile placeholder. The NUL prefix
    // cannot collide with a real profile name, not even the "" name.
    const NO_ACTIVE_PROFILE = '\u0000no-active-profile'
    const DRAFT_STORAGE_PREFIX = '@tanyun/pstack-dsh#models-draft:'
    const DRAFT_STORAGE_VERSION = 1
    const CAPSULE_FOLLOW = '\u0000follow-file-default'
    const CAPSULE_MISSING = '\u0000missing-profile'
    const CAPSULE_PROFILE_PREFIX = 'profile:'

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

    function contentText(config) {
      const copy = clone(config)
      delete copy?.activeProfile
      const profiles = copy?.profiles
      if (!isRouteObject(profiles)) return canonical(copy)
      for (const profile of Object.values(profiles)) {
        if (!isRouteObject(profile) || !isRouteObject(profile.routes)) continue
        for (const role of Object.keys(profile.routes)) {
          if (profile.routes[role] === INHERIT) delete profile.routes[role]
        }
      }
      return canonical(copy)
    }

    function pointerOf(config) {
      return typeof config?.activeProfile === 'string' ? config.activeProfile : undefined
    }

    function pendingChanges(config, base) {
      return contentText(config) !== contentText(base) || pointerOf(config) !== pointerOf(base)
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
      if (name !== name.trim()) return 'namePadded'
      if (RESERVED_PROFILE_NAMES.has(name)) return 'nameReserved'
      if (name !== current && Object.hasOwn(profiles, name)) return 'nameDuplicate'
      return null
    }

    function withSwitchedProfile(draft, name) {
      if (typeof name !== 'string') {
        const copy = { ...draft }
        delete copy.activeProfile
        return copy
      }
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

    function withRenamedProfile(draft, old, name) {
      if (old === undefined || old === name || !Object.hasOwn(draft.profiles, old)) return draft
      const profiles = Object.fromEntries(
        Object.keys(draft.profiles).map(key => [key === old ? name : key, draft.profiles[key]]),
      )
      return { ...draft, activeProfile: draft.activeProfile === old ? name : draft.activeProfile, profiles }
    }

    function withDeletedProfile(draft) {
      const name = draft.activeProfile
      if (name === undefined || !Object.hasOwn(draft.profiles, name)) return draft
      const profiles = { ...draft.profiles }
      delete profiles[name]
      return { ...draft, activeProfile: undefined, profiles }
    }

    function withBudget(draft, budget) {
      const name = draft.activeProfile
      if (typeof name !== 'string' || !Object.hasOwn(draft.profiles, name)) return draft
      const profile = draft.profiles[name]
      const copy = { ...profile }
      if (budget === undefined || budget === null || budget === '') delete copy.budget
      else copy.budget = budget
      return { ...draft, profiles: { ...draft.profiles, [name]: copy } }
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
      const paddedNames = []
      if (draft === null || draft === undefined) return { byProfile, hasBlankName, reservedNames, paddedNames }
      for (const [name, profile] of Object.entries(draft.profiles ?? {})) {
        if (typeof name !== 'string' || name.trim() === '') hasBlankName = true
        else if (name !== name.trim()) paddedNames.push(name)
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
      return { byProfile, hasBlankName, reservedNames, paddedNames }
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

    function profileSummary(t, routes) {
      let count = 0
      const providers = new Set()
      for (const role of ROLE_ORDER) {
        const value = routes[role]
        for (const seat of Array.isArray(value) ? value : [value]) {
          if (isRouteObject(seat) && typeof seat.provider === 'string' && seat.provider !== '') {
            count += 1
            providers.add(seat.provider)
          }
        }
      }
      const routeWord = count === 1 ? t('summaryRoute') : t('summaryRoutes')
      const providerWord = providers.size === 1 ? t('summaryProvider') : t('summaryProviders')
      return `${count} ${routeWord} · ${providers.size} ${providerWord}`
    }

    /** Save is blocked while a load or save runs, without a pending change or migration,
     * while the document answers to a session the view left, or while any row or name
     * is invalid, or a profile name is reserved or padded. */
    function saveBlocked({ loading, saving, dirty, migration, sessionMismatch, activeIssues, hiddenIssues, blankName, reservedNames, paddedNames }) {
      return loading || saving || sessionMismatch || (!dirty && !migration)
        || activeIssues.length > 0 || hiddenIssues || blankName
        || reservedNames?.length > 0 || paddedNames?.length > 0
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

    /** A project missing from the registry moves the page to a live one, or to user scope. */
    function reconcileProject(project, scope, projects) {
      if (project === null || project === undefined) return undefined
      const list = Array.isArray(projects) ? projects : []
      if (list.some(entry => entry?.path === project)) return undefined
      return { project: list[0]?.path ?? null, scope: list.length === 0 && scope === 'project' ? 'user' : scope }
    }

    const sessions = new Map()

    /** Global document revision: bumped whenever a session's known document changes. */
    let documentRevision = 0

    function sessionFor(path) {
      let session = sessions.get(path)
      if (session === undefined) {
        session = new DocSession(path)
        sessions.set(path, session)
      }
      return session
    }

    function sameQuery(a, b) {
      return a !== null && b !== null && a.scope === b.scope && a.project === b.project
        && a.sessionId === b.sessionId && a.sessionCwd === b.sessionCwd
    }

    /** One document session per file path: the single owner of the draft,
     * the known document, the one in-flight write, and the stored mirror. */
    class DocSession {
      constructor(path) {
        this.path = path
        this.epoch = 0
        this.context = null
        this.base = null
        this.lastChanged = 0
        this.draft = null
        this.mirror = null
        this.saveState = null
        this.restored = false
        this.exists = null
        this.sourceVersion = null
        this.readError = null
        this.readFailed = false
        this.writing = false
        this.listeners = new Set()
      }

      subscribe(listener) {
        this.listeners.add(listener)
        return () => this.listeners.delete(listener)
      }

      pending() {
        return this.draft !== null && pendingChanges(this.draft, this.base)
      }

      bump() {
        this.epoch += 1
      }

      close() {
        this.bump()
      }

      updateDraft(next) {
        this.draft = next
        this.persist()
        this.settle()
        this.notify()
      }

      discard() {
        this.bump()
        this.draft = clone(this.base)
        this.restored = false
        this.saveState = null
        this.persist()
        this.notify()
      }

      applyLoad(body, query, captured, requestedAt) {
        const loaded = body.config ?? EMPTY_CONFIG
        const outcome = { adopted: false, restored: false }
        const readFailed = body.exists === true && body.config === null
          && body.error !== null && body.error !== undefined
        const stale = (captured !== null && (this.epoch !== captured.epoch || this.base !== captured.base))
          || this.lastChanged > requestedAt
        if (this.draft === null) {
          const stored = readStoredDraft(this.path)
          this.base = loaded
          this.lastChanged = ++documentRevision
          if (stored !== null && pendingChanges(stored, loaded)) {
            this.draft = stored
            this.mirror = stored
            this.restored = true
            outcome.restored = true
          } else {
            if (stored !== null) removeStoredDraft(this.path)
            this.draft = clone(loaded)
          }
          this.exists = body.exists ?? null
          this.sourceVersion = body.sourceVersion ?? null
          this.readError = body.error ?? null
          this.readFailed = readFailed
        } else if (stale) {
          // The body predates the document this session already holds, so
          // only the query part of the response may land.
        } else if (this.pending() || this.writing) {
          this.exists = body.exists ?? null
          this.sourceVersion = body.sourceVersion ?? null
          this.readError = body.error ?? null
          this.readFailed = readFailed
        } else {
          this.base = loaded
          this.lastChanged = ++documentRevision
          this.draft = clone(loaded)
          this.exists = body.exists ?? null
          this.sourceVersion = body.sourceVersion ?? null
          this.readError = body.error ?? null
          this.readFailed = readFailed
          if (this.saveState?.kind === 'error') this.saveState = null
          outcome.adopted = true
        }
        if (this.context === null || !sameQuery(this.context, query)) {
          this.bump()
          this.context = query
        }
        this.settle()
        this.notify()
        return outcome
      }

      switchProfile(name, { confirm, catalog }) {
        if (this.pending() && !confirm()) return Promise.resolve(false)
        const candidate = withSwitchedProfile(this.base, name)
        const issues = collectIssues(candidate, catalog)
        if (!Object.hasOwn(this.base.profiles ?? {}, name)
          || issues.byProfile.size > 0 || issues.hasBlankName || issues.reservedNames.length > 0
          || issues.paddedNames.length > 0) {
          this.updateDraft(withSwitchedProfile(this.draft, name))
          return Promise.resolve(true)
        }
        return this.write('switch', name)
      }

      save() {
        return this.write('save')
      }

      write(kind, name) {
        if (this.writing) return Promise.resolve(false)
        this.writing = true
        this.saveState = { kind: 'saving' }
        this.notify()
        return this.runWrite(kind, name)
      }

      async runWrite(kind, name) {
        const payload = kind === 'switch' ? withSwitchedProfile(this.base, name) : this.draft
        try {
          const body = await putModels(this.context.scope, this.context.project, this.context.sessionId, payload)
          const written = body?.config ?? clone(payload)
          const adopted = contentText(this.draft) === contentText(this.base)
          this.base = written
          this.lastChanged = ++documentRevision
          if (kind === 'save') {
            this.draft = clone(written)
            const stored = readStoredDraft(this.path)
            if (stored === null || canonical(stored) === canonical(payload)) this.persist()
          } else {
            const next = withSwitchedProfile(this.draft, name)
            this.draft = adopted ? clone(written) : next
            const stored = readStoredDraft(this.path)
            if (stored === null || canonical(stored) === canonical(this.mirror)) this.persist()
          }
          this.exists = true
          this.sourceVersion = 2
          this.readError = null
          this.readFailed = false
          this.saveState = { kind: 'success' }
          this.writing = false
          this.settle()
          this.notify()
          return true
        } catch (error) {
          this.saveState = { kind: 'error', text: formatError(error) }
          this.writing = false
          this.settle()
          this.notify()
          return false
        }
      }

      settle() {
        if (!this.pending()) this.restored = false
        if (staleSavedStatus(this.pending(), this.saveState)) this.saveState = null
      }

      persist() {
        if (this.pending()) {
          writeStoredDraft(this.path, this.draft)
          this.mirror = this.draft
        } else {
          removeStoredDraft(this.path)
          this.mirror = null
        }
      }

      notify() {
        for (const listener of this.listeners) listener()
      }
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

    async function fetchModels(scope, project, session, cwd) {
      const params = new URLSearchParams({ scope })
      if (project !== null && project !== undefined) params.set('project', project)
      if (session !== null && session !== undefined) params.set('session', session)
      if (cwd !== null && cwd !== undefined) params.set('cwd', cwd)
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
      pageTitle: 'Model routes',
      loading: 'Loading…',
      loadFailed: 'Load failed:',
      reload: 'Reload',
      save: 'Save',
      saving: 'Saving…',
      saveSuccess: 'Saved.',
      saveFailed: 'Save failed:',
      reloadConfirm: 'Discard unsaved changes and reload?',
      switchConfirm: 'Discard unsaved changes?',
      profileSwitchConfirm: 'Unsaved edits to other profiles stay in the draft. Click Save after the switch to write them to the file. Switch profile?',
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
      summaryRoute: 'route',
      summaryRoutes: 'routes',
      summaryProvider: 'provider',
      summaryProviders: 'providers',
      namePlaceholder: 'Profile name',
      newProfile: 'New',
      duplicateProfile: 'Duplicate',
      renameProfile: 'Rename',
      deleteProfile: 'Delete',
      nameBlank: 'Enter a profile name.',
      nameDuplicate: 'That name is already used.',
      nameReserved: 'That name is reserved.',
      namePadded: 'That name has leading or trailing whitespace.',
      nameReservedNotice: 'Rename or delete the reserved profile:',
      namePaddedNotice: 'Rename or delete the profile whose name has leading or trailing whitespace:',
      nameBlankNotice: 'A profile has a blank name. Rename it.',
      activeProfile: 'Active',
      noActiveProfile: 'No profile is active',
      roleFeatureRefactoring: 'Feature & refactoring',
      roleBugFix: 'Bug fix',
      rolePerfIssue: 'Performance fix',
      roleHillclimb: 'Hillclimb',
      roleJudgmentProse: 'Judgment & prose',
      roleSwarmWorkers: 'Swarm workers',
      roleHowExplorer: 'HOW explorer',
      roleArenaRunners: 'Arena runners',
      roleArenaCrossJudge: 'Arena cross-judge pool',
      roleInterrogateReviewers: 'Interrogate reviewers',
      groupCore: 'Core coding',
      groupCoreHint: 'Delegated roles that carry the main coding work.',
      groupJudgment: 'Judgment and exploration',
      groupJudgmentHint: 'Review verdicts, prose, and design exploration.',
      groupPanel: 'Review panel seats',
      groupPanelHint: 'One route per seat. Seats can mix providers.',
      providerColumn: 'Provider',
      modelColumn: 'Model',
      effortColumn: 'Effort',
      seatLabel: 'Seat',
      addSeat: 'Add seat',
      seatLimitTitle: 'The seat limit is reached.',
      seatLimitNote: 'Seats full',
      removeSeat: 'Remove',
      inheritRoute: 'Inherit session',
      customRoute: 'Custom',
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
      settingsNav: 'pstack models',
      compactProfilesLabel: 'Profiles',
      activeProfileRowTitle: 'Active profile',
      activeProfileRowDesc: 'All pstack skills read this profile only',
      budgetRowTitle: 'Reasoning budget',
      budgetRowDesc: "Step each role's effort down the model's supported tiers",
      budgetUnset: 'Not set',
      budgetLarge: 'large · Highest reasoning',
      budgetMedium: 'medium · High reasoning',
      budgetSmall: 'small · Low reasoning',
      manageRowTitle: 'Manage',
      manageRowDesc: 'Create, rename, or delete profiles',
      deleteProfileConfirm: 'Delete the active profile?',
      cancelLabel: 'Cancel',
      rolesSectionLabel: 'Role routes',
      rolesSectionHint: 'Panel roles list every seat (up to 3) · select a role to edit',
      seatCount: 'seats',
      restoreButton: 'Restore',
      capsuleModeLabel: 'pstack mode',
      capsuleModeOnTitle: 'pstack mode is on — turn off (/pstack-mode off)',
      capsuleModeOffTitle: 'pstack mode is off — turn on (/pstack-mode on)',
      capsuleProfileLabel: 'Session pstack profile',
      capsuleFollowProfile: 'Follow file default ({profile})',
      capsuleFollowNoActive: 'Follow file default (no active profile)',
      capsuleMissingUsing: '{profile} (missing; using {active})',
      capsuleMissingNoActive: '{profile} (missing; no active profile)',
      capsuleThisSession: 'this session',
      capsuleNotConfigured: 'Not configured',
      capsuleUnavailable: 'Unavailable',
      capsuleHelpNotConfigured: 'No pstack profile is available. Run /setup-pstack or create one on the pstack Configure page under Plugins.',
      capsuleHelpUnavailable: 'Could not read the pstack profile options. {error}',
      capsuleLoading: 'Loading…',
      capsuleSendFailed: 'Command not sent: {error}',
      capsuleCommandNoRow: 'The command did not run.',
    }

    const zh = {
      summary: '选择 pstack 每个角色使用的模型路由。',
      pageTitle: '模型路由',
      loading: '正在加载…',
      loadFailed: '加载失败：',
      reload: '重新加载',
      save: '保存',
      saving: '正在保存…',
      saveSuccess: '已保存。',
      saveFailed: '保存失败：',
      reloadConfirm: '放弃未保存的更改并重新加载？',
      switchConfirm: '放弃未保存的更改？',
      profileSwitchConfirm: '其他预设的未保存修改会保留在草稿中。切换后仍需点「保存」写入文件。要切换预设吗？',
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
      summaryRoute: '条路由',
      summaryRoutes: '条路由',
      summaryProvider: '个提供商',
      summaryProviders: '个提供商',
      namePlaceholder: '预设名称',
      newProfile: '新建',
      duplicateProfile: '复制',
      renameProfile: '重命名',
      deleteProfile: '删除',
      nameBlank: '请输入预设名称。',
      nameDuplicate: '该名称已被使用。',
      nameReserved: '该名称是保留名称。',
      namePadded: '该名称的首尾不能有空白。',
      nameReservedNotice: '重命名或删除保留名称的预设：',
      namePaddedNotice: '重命名或删除名称首尾有空白的预设：',
      nameBlankNotice: '有一个预设名称为空，请重命名。',
      activeProfile: '生效中',
      noActiveProfile: '没有生效的预设',
      roleFeatureRefactoring: '功能与重构',
      roleBugFix: '缺陷修复',
      rolePerfIssue: '性能修复',
      roleHillclimb: '指标爬坡',
      roleJudgmentProse: '判断与写作',
      roleSwarmWorkers: 'Swarm 工人',
      roleHowExplorer: 'HOW 探索',
      roleArenaRunners: 'Arena 选手',
      roleArenaCrossJudge: 'Arena 交叉评审',
      roleInterrogateReviewers: 'Interrogate 评审员',
      groupCore: '核心编码',
      groupCoreHint: '承担主要编码工作的委托角色。',
      groupJudgment: '判断与探索',
      groupJudgmentHint: '评审裁决、文档写作与方案探索。',
      groupPanel: '评审团席位',
      groupPanelHint: '每个席位一条路由。多席席位可以混用不同提供商。',
      providerColumn: '提供商',
      modelColumn: '模型',
      effortColumn: '推理力度',
      seatLabel: '席位',
      addSeat: '添加席位',
      seatLimitTitle: '席位已达上限。',
      seatLimitNote: '席位已满',
      removeSeat: '移除',
      inheritRoute: '继承会话',
      customRoute: '自定义',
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
      settingsNav: 'pstack 模型',
      compactProfilesLabel: '配置文件',
      activeProfileRowTitle: '活动配置文件',
      activeProfileRowDesc: '所有 pstack 技能只读取此配置文件',
      budgetRowTitle: '推理预算',
      budgetRowDesc: '沿模型支持的档位下移各角色的推理力度',
      budgetUnset: '未设置',
      budgetLarge: 'large · 最高推理',
      budgetMedium: 'medium · 高推理',
      budgetSmall: 'small · 低推理',
      manageRowTitle: '管理',
      manageRowDesc: '新建、重命名或删除配置文件',
      deleteProfileConfirm: '要删除当前预设吗？',
      cancelLabel: '取消',
      rolesSectionLabel: '角色路由',
      rolesSectionHint: '面板角色列出全部席位（最多 3 席）· 点按角色行展开编辑',
      seatCount: '席',
      restoreButton: '还原',
      capsuleModeLabel: 'pstack 模式',
      capsuleModeOnTitle: 'pstack 模式已开启 — 关闭（/pstack-mode off）',
      capsuleModeOffTitle: 'pstack 模式已关闭 — 开启（/pstack-mode on）',
      capsuleProfileLabel: '本会话 pstack 预设',
      capsuleFollowProfile: '跟随文件默认（{profile}）',
      capsuleFollowNoActive: '跟随文件默认（无生效预设）',
      capsuleMissingUsing: '{profile}（缺失；使用 {active}）',
      capsuleMissingNoActive: '{profile}（缺失；无生效预设）',
      capsuleThisSession: '仅本会话',
      capsuleNotConfigured: '未配置',
      capsuleUnavailable: '不可用',
      capsuleHelpNotConfigured: '没有可用的 pstack 预设。请运行 /setup-pstack，或在「插件」的 pstack 配置页面创建一个。',
      capsuleHelpUnavailable: '无法读取 pstack 预设选项。{error}',
      capsuleLoading: '正在加载…',
      capsuleSendFailed: '命令未发送：{error}',
      capsuleCommandNoRow: '命令未执行。',
    }

    const CSS = `
.pstack-models-root{container-type:inline-size;display:flex;flex-direction:column;--pstack-models-mono:ui-monospace,'SF Mono','JetBrains Mono',Menlo,Consolas,monospace;}
.pstack-models-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;padding:2px 0 14px;}
.pstack-models-title{margin:0;font-size:15px;font-weight:600;line-height:1.4;letter-spacing:0.01em;color:var(--dsw-alias-label-primary);}
.pstack-models-scopeBar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;}
.pstack-models-scopeGroup{display:inline-flex;gap:2px;padding:2px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);}
.pstack-models-scopeButton{appearance:none;border:0;height:26px;padding:0 14px;border-radius:var(--dsw-radius-sm);background:transparent;font:inherit;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);cursor:pointer;}
.pstack-models-scopeButton[aria-pressed='true']{background:var(--dsw-alias-bg-layer-4);color:var(--dsw-alias-label-primary);font-weight:500;box-shadow:0 1px 2px rgba(0,0,0,0.14);}
.pstack-models-scopeButton:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px;}
.pstack-models-scopeButton:disabled{cursor:default;opacity:0.4;}
.pstack-models-projectLabel{display:inline-flex;align-items:center;min-width:0;}
.pstack-models-projectSelect{width:auto;max-width:220px;}
.pstack-models-noProjects{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-status{margin:0 0 12px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-statusError{color:var(--dsw-alias-state-error-primary);}
.pstack-models-statusSuccess{color:var(--dsw-alias-state-success-primary);}
.pstack-models-notices{display:flex;flex-direction:column;gap:6px;margin:0 0 14px;}
.pstack-models-notice{margin:0;padding:8px 12px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-card-fill);font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);}
.pstack-models-noticeError{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);color:var(--dsw-alias-state-error-primary);}
.pstack-models-editors{margin:0;padding:0;border:0;min-width:0;display:grid;grid-template-columns:232px minmax(0,1fr);gap:20px;align-items:start;}
.pstack-models-side{min-width:0;display:flex;flex-direction:column;gap:8px;}
.pstack-models-sideHead{display:flex;align-items:baseline;gap:6px;padding:0 2px;}
.pstack-models-sideTitle{margin:0;font-size:12px;font-weight:600;line-height:1.5;color:var(--dsw-alias-label-secondary);}
.pstack-models-sideCount{font-size:12px;font-weight:400;color:var(--dsw-alias-label-tertiary);}
.pstack-models-tag{display:inline-flex;align-items:center;margin-left:auto;padding:1px 6px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary);}
.pstack-models-tagError{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);}
.pstack-models-noActive{margin:0;padding:4px 2px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);}
.pstack-models-cards{display:flex;flex-direction:column;gap:8px;}
.pstack-models-card{border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-card-fill);padding:9px 10px;}
.pstack-models-cardActive{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 55%,transparent);background:var(--dsw-alias-bg-layer-3);}
.pstack-models-cardRow{display:flex;align-items:center;gap:7px;}
.pstack-models-profile{flex:1 1 auto;min-width:0;display:inline-flex;align-items:center;gap:7px;appearance:none;border:0;padding:0 0 0 14px;background:transparent;font:inherit;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary);cursor:pointer;text-align:left;}
.pstack-models-profileActive{padding-left:0;}
.pstack-models-profileName{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.pstack-models-dot{flex:none;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-business-primary);}
.pstack-models-profileTag{flex:none;padding:1px 7px;border-radius:6px;font-size:10.5px;line-height:1.5;color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);}
.pstack-models-cardSummary{margin:5px 0 0;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-cardActions{display:flex;gap:2px;margin-top:7px;padding-top:7px;border-top:0.5px solid var(--dsw-alias-border-l1);}
.pstack-models-profile:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.pstack-models-profile:disabled{opacity:0.4;cursor:default;}
.pstack-models-nameRow{display:flex;gap:6px;}
.pstack-models-input,.pstack-models-select{height:30px;padding:0 24px 0 10px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-3);font:inherit;font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-primary);}
.pstack-models-input{flex:1 1 auto;min-width:0;}
.pstack-models-select{min-width:0;}
.pstack-models-input:focus-visible,.pstack-models-select:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary);}
.pstack-models-input:disabled,.pstack-models-select:disabled{color:var(--dsw-alias-label-tertiary);cursor:default;}
.pstack-models-button{appearance:none;display:inline-flex;align-items:center;justify-content:center;height:30px;padding:0 12px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-3);font:inherit;font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-primary);cursor:pointer;}
.pstack-models-button:disabled{opacity:0.4;cursor:default;}
.pstack-models-button:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.pstack-models-buttonSmall{height:24px;padding:0 9px;font-size:11.5px;border-radius:7px;}
.pstack-models-buttonIcon{flex:none;width:26px;height:26px;padding:0;font-size:16px;line-height:1;}
.pstack-models-buttonGhost{border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary);}
.pstack-models-buttonDanger{color:var(--dsw-alias-state-error-primary);}
.pstack-models-buttonPrimary{border-color:transparent;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3);padding:0 16px;font-weight:500;}
@media (hover:hover){
  .pstack-models-button:not(:disabled):not(.pstack-models-buttonPrimary):hover{background:var(--dsw-alias-card-fill-hover);}
  .pstack-models-buttonGhost:not(:disabled):hover{color:var(--dsw-alias-label-primary);}
  .pstack-models-card:not(.pstack-models-cardActive):hover{border-color:var(--dsw-alias-border-l3);}
}
.pstack-models-nameIssue{margin:2px 0 0;font-size:11px;line-height:1.5;color:var(--dsw-alias-state-error-primary);}
.pstack-models-main{container-type:inline-size;min-width:0;display:flex;flex-direction:column;}
.pstack-models-group{display:flex;flex-direction:column;}
.pstack-models-group + .pstack-models-group{margin-top:18px;}
.pstack-models-groupHead{display:flex;align-items:baseline;gap:8px;margin:0 0 2px;}
.pstack-models-groupTitle{margin:0;font-size:12px;font-weight:600;line-height:1.5;color:var(--dsw-alias-label-secondary);}
.pstack-models-groupCount{font-size:12px;font-weight:400;color:var(--dsw-alias-label-tertiary);}
.pstack-models-groupHint{margin:0 0 8px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-roleCard{display:flex;align-items:center;justify-content:space-between;gap:10px 14px;padding:9px 14px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-card-fill);}
.pstack-models-roleCard + .pstack-models-roleCard{margin-top:7px;}
.pstack-models-roleCard > .pstack-models-seat{flex:1 1 auto;}
.pstack-models-roleName{flex:none;width:150px;min-width:0;display:flex;flex-direction:column;gap:1px;}
.pstack-models-roleTitle{font-size:13px;font-weight:500;line-height:1.5;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.pstack-models-roleSlug{font-family:var(--pstack-models-mono);font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.pstack-models-panelCard{flex-wrap:wrap;align-items:flex-start;}
.pstack-models-seats{flex:1 1 260px;min-width:0;display:flex;flex-direction:column;gap:6px;padding-top:1px;}
.pstack-models-seat{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0;}
.pstack-models-seatNo{flex:none;width:44px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-editor{flex:1 1 200px;min-width:0;display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:6px;}
.pstack-models-selectProvider{flex:1 1 110px;max-width:170px;}
.pstack-models-selectModel{flex:1 1 140px;max-width:230px;font-family:var(--pstack-models-mono);font-size:11.5px;}
.pstack-models-selectEffort{flex:0 1 96px;min-width:88px;}
.pstack-models-rowIssues{flex-basis:100%;display:flex;flex-wrap:wrap;justify-content:flex-end;gap:4px;}
.pstack-models-inheritChip{display:inline-flex;align-items:center;gap:7px;height:30px;padding:0 12px;border:1px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:transparent;font:inherit;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary);white-space:nowrap;}
.pstack-models-inheritSlug{font-family:var(--pstack-models-mono);font-size:10.5px;opacity:0.75;}
.pstack-models-seatFoot{display:flex;align-items:center;justify-content:flex-end;gap:8px;}
.pstack-models-seatNote{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-footer{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 16px;margin-top:16px;padding:10px 2px;border-top:0.5px solid var(--dsw-alias-border-l2);}
.pstack-models-footerMain{min-width:0;display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 16px;}
.pstack-models-footerStatus{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 12px;min-width:0;}
.pstack-models-statusLine{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-unsaved{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-business-primary);}
.pstack-models-pathBox{display:flex;align-items:baseline;gap:8px;min-width:0;}
.pstack-models-pathLabel{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-path{min-width:0;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--pstack-models-mono);font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-footerActions{display:flex;gap:8px;flex:none;}
.pstack-models-applyHint{margin:8px 0 0;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-srOnly{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0;}
.pstack-models-compact{display:block;padding-top:8px;margin-bottom:-24px;}
.pstack-models-pageTitle{margin:0;font-size:17px;font-weight:600;line-height:1.4;color:var(--dsw-alias-label-primary);}
.pstack-models-compact .pstack-models-notices{margin:10px 0 0;}
.pstack-models-compact .pstack-models-notice{margin:0;}
.pstack-models-cEditors{display:block;border:0;margin:0;min-width:0;padding:0;}
.pstack-models-cLabel{margin:16px 0 0;font-size:12px;font-weight:500;line-height:1.5;color:var(--dsw-alias-label-secondary);}
.pstack-models-cHint{margin:2px 0 0;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-cCard{margin-top:8px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-card-fill);overflow:hidden;}
.pstack-models-cCard > * + *{border-top:0.5px solid var(--dsw-alias-border-l3);}
.pstack-models-cRow{display:flex;align-items:center;justify-content:space-between;gap:12px;min-width:0;padding:11px 14px;}
.pstack-models-cRowText{min-width:0;}
.pstack-models-cRowTitle{font-size:13px;font-weight:450;line-height:1.5;color:var(--dsw-alias-label-primary);}
.pstack-models-cRowDesc{margin-top:3px;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-cProfilePick{flex:none;display:inline-flex;align-items:center;gap:7px;height:28px;padding:0 6px 0 11px;border-radius:9px;background:var(--dsw-alias-bg-layer-3);}
.pstack-models-compact .pstack-models-dot{width:6px;height:6px;}
.pstack-models-compact .pstack-models-cProfileSelect{height:26px;border:0;padding:0 14px 0 0;background:transparent;font-size:12px;max-width:200px;}
.pstack-models-cBudgetSelect{flex:none;width:auto;max-width:220px;height:28px;font-size:12px;}
.pstack-models-cBtnSet{flex:none;display:inline-flex;gap:6px;}
.pstack-models-compact .pstack-models-buttonSmall{height:26px;}
.pstack-models-cManageRow{gap:6px;}
.pstack-models-cManageLabel{flex:none;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-compact .pstack-models-input{height:28px;font-size:12px;}
.pstack-models-compact .pstack-models-nameIssue{margin:0;padding:2px 14px 10px;font-size:11px;}
.pstack-models-cRole{position:relative;}
.pstack-models-cRoleHead{display:flex;align-items:center;gap:12px;width:100%;padding:11px 14px;border:0;background:transparent;font:inherit;text-align:left;color:inherit;cursor:pointer;appearance:none;}
.pstack-models-cRoleHead:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px;}
.pstack-models-cRoleText{flex:0 1 auto;min-width:0;display:flex;flex-direction:column;}
.pstack-models-cRoleName{display:flex;align-items:center;gap:6px;min-width:0;font-size:13px;font-weight:500;line-height:1.5;color:var(--dsw-alias-label-primary);white-space:nowrap;}
.pstack-models-cRoleNameText{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;}
.pstack-models-cRoleSlug{margin-top:2px;font-family:var(--pstack-models-mono);font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.pstack-models-cSeatsBadge{flex:none;padding:1px 6px;border-radius:6px;font-size:10px;line-height:1.4;color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 14%,transparent);}
.pstack-models-cRoute{margin-left:auto;flex:none;display:flex;align-items:center;gap:6px;padding-right:2px;}
.pstack-models-cRouteStacked{flex-direction:column;align-items:flex-end;gap:10px;padding-right:15px;}
.pstack-models-cRoleStacked .pstack-models-cRoleHead{align-items:flex-start;}
.pstack-models-cRoleStacked .pstack-models-chev{position:absolute;right:14px;top:16px;}
.pstack-models-cChip{font-family:var(--pstack-models-mono);font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-3);border-radius:6px;padding:3px 7px;white-space:nowrap;}
.pstack-models-cChipInherit{font-family:inherit;font-size:11px;color:var(--dsw-alias-label-tertiary);background:transparent;border:1px dashed var(--dsw-alias-border-l3);border-radius:6px;padding:2px 8px;}
.pstack-models-cChipMuted{color:var(--dsw-alias-label-tertiary);}
.pstack-models-cChipNo{margin-right:6px;font-size:10px;color:var(--dsw-alias-label-tertiary);}
.pstack-models-cRoleIssues{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:4px;padding:0 14px 11px;}
.pstack-models-chev{flex:none;width:10px;height:10px;color:var(--dsw-alias-label-tertiary);transition:transform 0.15s;}
.pstack-models-cRoleOpen .pstack-models-cChip{display:none;}
.pstack-models-cRoleOpen .pstack-models-chev{transform:rotate(180deg);}
.pstack-models-cBody{display:none;margin:0 12px 12px;border-radius:10px;background:var(--dsw-alias-bg-layer-3);padding:12px;}
.pstack-models-cRoleOpen .pstack-models-cBody{display:block;}
.pstack-models-cCaps{display:flex;gap:6px;margin-bottom:4px;font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-cCaps span:nth-child(1){flex:1.05;}
.pstack-models-cCaps span:nth-child(2){flex:1.5;}
.pstack-models-cCaps span:nth-child(3){flex:0.72;}
.pstack-models-compact .pstack-models-seat{position:relative;display:block;}
.pstack-models-compact .pstack-models-seat + .pstack-models-seat{margin-top:8px;}
.pstack-models-compact .pstack-models-seat:has(.pstack-models-buttonIcon){padding-right:24px;}
.pstack-models-compact .pstack-models-seatNo{display:block;width:auto;margin-bottom:4px;font-size:10.5px;font-weight:500;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-compact .pstack-models-editor{display:flex;flex:1 1 auto;justify-content:flex-start;gap:6px;min-width:0;}
.pstack-models-compact .pstack-models-selectProvider{flex:1.05;max-width:none;}
.pstack-models-compact .pstack-models-selectModel{flex:1.5;max-width:none;}
.pstack-models-compact .pstack-models-selectEffort{flex:0.72;min-width:0;}
.pstack-models-compact .pstack-models-select{height:28px;font-size:11.5px;}
.pstack-models-compact .pstack-models-inheritChip{height:28px;font-size:11.5px;}
.pstack-models-compact .pstack-models-buttonIcon{position:absolute;top:0;right:0;width:18px;height:18px;border-radius:5px;font-size:10px;line-height:1;}
.pstack-models-compact .pstack-models-rowIssues{margin-top:6px;}
.pstack-models-cAddSeat{margin-top:10px;width:100%;height:28px;border-style:dashed;background:transparent;font-size:11.5px;color:var(--dsw-alias-label-secondary);}
.pstack-models-foot{position:sticky;bottom:-24px;z-index:1;display:flex;align-items:center;gap:10px;margin:14px -24px 0;padding:10px 24px 12px;background:var(--dsw-alias-bg-layer-2);border-top:0.5px solid var(--dsw-alias-border-l3);}
.pstack-models-footMain{min-width:0;flex:1 1 auto;display:flex;flex-direction:column;gap:1px;}
.pstack-models-footStatus{display:flex;align-items:center;gap:7px;min-width:0;}
.pstack-models-compact .pstack-models-statusLine{margin:0;font-size:11px;}
.pstack-models-footDot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary);}
.pstack-models-footDirty{flex:none;font-size:11px;line-height:1.5;color:var(--dsw-alias-state-business-primary);}
.pstack-models-footPath{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--pstack-models-mono);font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-footHint{font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.pstack-models-footActions{margin-left:auto;display:flex;gap:8px;flex:none;}
.pstack-models-compact .pstack-models-footActions .pstack-models-button{height:28px;font-size:12px;}
.pstack-models-footIdle .pstack-models-button{opacity:0.35;}
@media (max-width:767px){
  .pstack-models-foot{margin-inline:-16px;padding-inline:16px;}
}
@container (max-width:840px){
  .pstack-models-editors{grid-template-columns:minmax(0,1fr);}
}
@container (max-width:560px){
  .pstack-models-roleName{width:auto;}
  .pstack-models-editor{justify-content:flex-start;}
  .pstack-models-selectProvider,.pstack-models-selectModel,.pstack-models-selectEffort{flex-basis:100%;max-width:none;}
}
`

    const CAPSULE_CSS = `
.pstack-capsule{position:relative;display:inline-flex;align-items:stretch;height:28px;max-width:100%;min-width:0;border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:20px;font-weight:500;overflow:visible;}
.pstack-capsule-mode{display:inline-flex;align-items:center;gap:5px;height:100%;padding:0 8px;border:0;border-radius:var(--dsw-radius-sm) 0 0 var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-weight:500;white-space:nowrap;cursor:pointer;}
.pstack-capsule-mode[aria-pressed='true']{background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary);}
.pstack-capsule-dot{flex:none;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-label-tertiary);}
.pstack-capsule-mode[aria-pressed='true'] .pstack-capsule-dot{background:var(--dsw-alias-state-business-primary);}
.pstack-capsule-mode:focus-visible,.pstack-capsule-select:focus-visible,.pstack-capsule-hint:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px;}
.pstack-capsule-mode:disabled,.pstack-capsule-select:disabled,.pstack-capsule-hint:disabled{opacity:0.5;cursor:default;}
.pstack-capsule-profile{display:inline-flex;align-items:center;gap:5px;min-width:0;flex:0 1 auto;padding:0 5px 0 6px;border-left:0.5px solid var(--dsw-alias-border-l2);}
.pstack-capsule-selectWrap{position:relative;display:inline-flex;align-items:center;min-width:0;flex:0 1 auto;}
.pstack-capsule-selectWrap::after{content:'';position:absolute;right:2px;top:50%;width:0;height:0;border-left:4px solid transparent;border-right:4px solid transparent;border-top:5px solid var(--dsw-alias-label-tertiary);transform:translateY(-50%);pointer-events:none;}
.pstack-capsule-select{appearance:none;-webkit-appearance:none;min-width:0;max-width:150px;height:100%;margin:0;padding:0 14px 0 2px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-weight:500;line-height:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;}
.pstack-capsule-tag{flex:none;display:inline-flex;align-items:center;height:16px;padding:0 4px;border-radius:4px;background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);color:var(--dsw-alias-state-business-primary);font-size:10px;line-height:16px;font-weight:500;white-space:nowrap;}
.pstack-capsule-hintWrap{position:relative;display:inline-flex;align-items:center;border-left:0.5px solid var(--dsw-alias-border-l2);}
.pstack-capsule-hint{display:inline-flex;align-items:center;height:100%;padding:0 8px;border:0;border-radius:0 var(--dsw-radius-sm) var(--dsw-radius-sm) 0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-weight:500;white-space:nowrap;cursor:pointer;}
.pstack-capsule-hint[aria-expanded='true']{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.pstack-capsule-placeholder{display:inline-flex;align-items:center;padding:0 8px;border-left:0.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);font-weight:400;white-space:nowrap;}
.pstack-capsule-help{position:absolute;left:0;bottom:calc(100% + 6px);z-index:40;width:max-content;max-width:min(280px,70vw);padding:8px 10px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;font-weight:400;white-space:normal;box-shadow:var(--dsw-elevation-soft);}
.pstack-capsule-error{border-color:var(--dsw-alias-state-error-primary);}
.pstack-capsule-live{display:inline-flex;align-items:center;max-width:160px;min-width:0;padding:0 7px 0 5px;border-left:0.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-state-error-primary);font-size:11px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.pstack-capsule-srOnly{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;}
@media (hover:hover){
  .pstack-capsule-mode:not(:disabled):hover,.pstack-capsule-hint:not(:disabled):hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
  .pstack-capsule-mode[aria-pressed='true']:not(:disabled):hover{background:color-mix(in srgb,var(--dsw-alias-state-business-tertiary),var(--dsw-alias-state-business-primary) 6%);color:var(--dsw-alias-state-business-primary);}
  .pstack-capsule-profile:has(.pstack-capsule-select:not(:disabled):hover){background:var(--dsw-alias-interactive-bg-hover);}
}
`

    let capsuleInstanceSeq = 0

    function formatTemplate(template, values) {
      return String(template).replace(/\{(\w+)\}/g, (match, key) => (
        Object.hasOwn(values, key) ? String(values[key]) : match
      ))
    }

    function errorMessage(error) {
      if (error && typeof error.message === 'string' && error.message !== '') return error.message
      return String(error)
    }

    function normalizeSessionOptions(payload) {
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error('invalid session options response')
      }
      if (!Array.isArray(payload.profiles) || payload.profiles.some(name => typeof name !== 'string')) {
        throw new Error('invalid session options profiles')
      }
      if (payload.activeProfile !== undefined && payload.activeProfile !== null && typeof payload.activeProfile !== 'string') {
        throw new Error('invalid session options activeProfile')
      }
      if (payload.error !== undefined && payload.error !== null && typeof payload.error !== 'string') {
        throw new Error('invalid session options error')
      }
      if (payload.readFailed !== undefined && typeof payload.readFailed !== 'boolean') {
        throw new Error('invalid session options readFailed')
      }
      if (payload.path !== undefined && typeof payload.path !== 'string') {
        throw new Error('invalid session options path')
      }
      return {
        path: typeof payload.path === 'string' ? payload.path : '',
        exists: payload.exists === true,
        readable: payload.readable === true,
        readFailed: payload.readFailed === true,
        error: typeof payload.error === 'string' ? payload.error : null,
        activeProfile: typeof payload.activeProfile === 'string' ? payload.activeProfile : null,
        profiles: payload.profiles.slice(),
      }
    }

    function capsuleProfileModel(options, pickedProfile, t) {
      const active = options.activeProfile
      const picked = typeof pickedProfile === 'string' ? pickedProfile : null
      const override = picked !== null
      const missing = override && !options.profiles.includes(picked)
      const followLabel = active === null
        ? t('capsuleFollowNoActive')
        : formatTemplate(t('capsuleFollowProfile'), { profile: active })
      const choices = [{ value: CAPSULE_FOLLOW, label: followLabel, disabled: false }]
      if (missing) {
        const label = active === null
          ? formatTemplate(t('capsuleMissingNoActive'), { profile: picked })
          : formatTemplate(t('capsuleMissingUsing'), { profile: picked, active })
        choices.push({ value: CAPSULE_MISSING, label, disabled: true })
      }
      options.profiles.forEach((name, index) => {
        choices.push({ value: `${CAPSULE_PROFILE_PREFIX}${index}`, label: name, disabled: false, profile: name })
      })
      const selected = !override
        ? CAPSULE_FOLLOW
        : missing
          ? CAPSULE_MISSING
          : `${CAPSULE_PROFILE_PREFIX}${options.profiles.indexOf(picked)}`
      const current = choices.find(choice => choice.value === selected)
      return {
        override,
        missing,
        choices,
        selected,
        selectedLabel: current === undefined ? selected : current.label,
      }
    }

    function PstackCapsuleComponent(props) {
      const { t, sessionId, useProjection, useSessions, executeCommand } = props
      const projection = typeof useProjection === 'function' ? useProjection('pstack') : undefined
      const workingDirectory = typeof useProjection === 'function' ? useProjection('workingDirectory') : undefined
      const headerCwd = typeof useSessions === 'function'
        ? useSessions(state => sessionId === undefined ? undefined : state?.byId?.[sessionId]?.cwd)
        : undefined
      const cwd = typeof workingDirectory === 'string' && workingDirectory !== '' ? workingDirectory : headerCwd
      const [options, setOptions] = useState(null)
      const [optionsError, setOptionsError] = useState(null)
      const [busy, setBusy] = useState(false)
      const [commandError, setCommandError] = useState(null)
      const [helpHover, setHelpHover] = useState(false)
      const [helpFocus, setHelpFocus] = useState(false)
      const [helpPinned, setHelpPinned] = useState(false)
      const aliveRef = useRef(true)
      const sessionRef = useRef(sessionId)
      const sessionEpochRef = useRef(0)
      const cwdRef = useRef(cwd)
      const requestRef = useRef(0)
      const busyRef = useRef(false)
      const errorTimerRef = useRef(null)
      const helpIdRef = useRef(null)
      const hintRef = useRef(null)
      if (helpIdRef.current === null) {
        capsuleInstanceSeq += 1
        helpIdRef.current = `pstack-capsule-help-${capsuleInstanceSeq}`
      }
      if (sessionRef.current !== sessionId) {
        sessionRef.current = sessionId
        sessionEpochRef.current += 1
      }
      cwdRef.current = cwd
      const visible = projection !== undefined && projection !== null
      const mode = visible && projection.mode === 'on' ? 'on' : 'off'
      const pickedProfile = visible && typeof projection.pickedProfile === 'string' ? projection.pickedProfile : null

      function clearErrorTimer() {
        if (errorTimerRef.current !== null) {
          clearTimeout(errorTimerRef.current)
          errorTimerRef.current = null
        }
      }

      function reportCommandError(message) {
        setCommandError(message)
        clearErrorTimer()
        errorTimerRef.current = setTimeout(() => {
          errorTimerRef.current = null
          if (aliveRef.current) setCommandError(null)
        }, 6000)
      }

      function closeHelp() {
        setHelpPinned(false)
        setHelpFocus(false)
        setHelpHover(false)
      }

      useEffect(() => {
        aliveRef.current = true
        return () => {
          aliveRef.current = false
          requestRef.current += 1
          if (errorTimerRef.current !== null) {
            clearTimeout(errorTimerRef.current)
            errorTimerRef.current = null
          }
        }
      }, [])

      useEffect(() => {
        busyRef.current = false
        setBusy(false)
        setCommandError(null)
        setHelpHover(false)
        setHelpFocus(false)
        setHelpPinned(false)
        if (errorTimerRef.current !== null) {
          clearTimeout(errorTimerRef.current)
          errorTimerRef.current = null
        }
      }, [sessionId])

      function loadOptions() {
        if (!aliveRef.current) return
        const seq = requestRef.current + 1
        requestRef.current = seq
        const sessionAt = sessionRef.current
        const cwdAt = cwdRef.current
        const query = typeof cwdAt === 'string' && cwdAt !== '' ? `?cwd=${encodeURIComponent(cwdAt)}` : ''
        const isCurrent = () => aliveRef.current
          && seq === requestRef.current
          && sessionRef.current === sessionAt
          && cwdRef.current === cwdAt
        let pending
        try {
          pending = fetch(`${SESSION_OPTIONS_API}${query}`, { cache: 'no-store' })
        } catch (error) {
          setOptionsError(errorMessage(error))
          return
        }
        Promise.resolve(pending).then(async response => {
          if (!isCurrent()) return
          if (!response || response.ok !== true) {
            let detail = ''
            if (response && typeof response.json === 'function') {
              try {
                const body = await response.json()
                if (body && typeof body === 'object' && body.error && typeof body.error.message === 'string') {
                  detail = body.error.message
                }
              } catch {}
            }
            if (!isCurrent()) return
            const status = response && typeof response.status === 'number' ? `HTTP ${response.status}` : ''
            throw new Error(detail || status || 'Request failed')
          }
          const payload = await response.json()
          if (!isCurrent()) return
          const next = normalizeSessionOptions(payload)
          setOptions(next)
          setOptionsError(null)
        }).catch(error => {
          if (!isCurrent()) return
          setOptionsError(errorMessage(error))
        })
      }

      useEffect(() => {
        if (!visible) return undefined
        setOptions(null)
        setOptionsError(null)
        loadOptions()
        const onFocus = () => { loadOptions() }
        const canListen = typeof window !== 'undefined' && typeof window.addEventListener === 'function'
        if (canListen) window.addEventListener('focus', onFocus)
        return () => {
          if (canListen) window.removeEventListener('focus', onFocus)
          requestRef.current += 1
        }
      }, [cwd, sessionId, visible])

      const helpShown = helpHover || helpFocus || helpPinned

      useEffect(() => {
        if (!visible || !helpShown) return undefined
        const canListen = typeof document !== 'undefined' && typeof document.addEventListener === 'function'
        if (!canListen) return undefined
        const onPointerDown = event => {
          const target = event?.target
          const node = hintRef.current
          if (node && target && typeof node.contains === 'function' && node.contains(target)) return
          closeHelp()
        }
        const onKeyDown = event => {
          if (event?.key === 'Escape') closeHelp()
        }
        document.addEventListener('pointerdown', onPointerDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [helpShown, visible])

      async function dispatchCommand(line) {
        if (busyRef.current) return
        const sessionAt = sessionRef.current
        const epochAt = sessionEpochRef.current
        const isCurrent = () => aliveRef.current
          && sessionRef.current === sessionAt
          && sessionEpochRef.current === epochAt
        busyRef.current = true
        setBusy(true)
        clearErrorTimer()
        setCommandError(null)
        try {
          if (typeof executeCommand !== 'function') throw new Error('command dispatcher unavailable')
          const result = await executeCommand(line)
          if (!isCurrent()) return
          if (!result || typeof result !== 'object' || result.ok !== true) {
            const failure = result && typeof result === 'object' ? result.error : undefined
            const message = failure && typeof failure.message === 'string' && failure.message !== ''
              ? failure.message
              : failure && typeof failure.code === 'string' && failure.code !== ''
                ? failure.code
                : 'command failed'
            reportCommandError(message)
          } else if (result.value === undefined || result.value === null) {
            reportCommandError(t('capsuleCommandNoRow'))
          } else {
            const outcome = result.value.result
            if (!outcome || (outcome.kind !== 'success' && outcome.kind !== 'error')) {
              reportCommandError(t('capsuleCommandNoRow'))
            }
          }
        } catch (error) {
          if (isCurrent()) reportCommandError(errorMessage(error))
        } finally {
          if (isCurrent()) {
            loadOptions()
            busyRef.current = false
            setBusy(false)
          }
        }
      }

      if (!visible) return null

      const helpId = helpIdRef.current

      function renderHint(labelKey, helpText) {
        return h('span', { className: 'pstack-capsule-hintWrap', ref: hintRef },
          h('button', {
            type: 'button',
            className: 'pstack-capsule-hint',
            title: helpText,
            disabled: busy,
            'aria-describedby': helpShown ? helpId : undefined,
            'aria-expanded': helpShown,
            onMouseEnter: () => setHelpHover(true),
            onMouseLeave: () => setHelpHover(false),
            onFocus: () => { setHelpFocus(true); loadOptions() },
            onBlur: () => { setHelpFocus(false); setHelpPinned(false); setHelpHover(false) },
            onClick: () => {
              if (helpPinned) closeHelp()
              else setHelpPinned(true)
              loadOptions()
            },
          }, t(labelKey)),
          helpShown
            ? h('span', { id: helpId, className: 'pstack-capsule-help', role: 'tooltip' }, helpText)
            : null)
      }

      let right
      if (optionsError !== null) {
        const helpText = formatTemplate(t('capsuleHelpUnavailable'), { error: optionsError })
        right = renderHint('capsuleUnavailable', helpText)
      } else if (options === null) {
        right = h('span', { className: 'pstack-capsule-placeholder' }, t('capsuleLoading'))
      } else if (options.profiles.length === 0) {
        right = options.readFailed
          ? renderHint('capsuleUnavailable', formatTemplate(t('capsuleHelpUnavailable'), { error: options.error ?? '' }))
          : renderHint('capsuleNotConfigured', t('capsuleHelpNotConfigured'))
      } else {
        const model = capsuleProfileModel(options, pickedProfile, t)
        right = h('span', { className: 'pstack-capsule-profile' },
          h('span', { className: 'pstack-capsule-selectWrap' },
            h('select', {
              className: 'pstack-capsule-select',
              'aria-label': t('capsuleProfileLabel'),
              value: model.selected,
              title: model.selectedLabel,
              disabled: busy,
              onFocus: () => { loadOptions() },
              onPointerDown: () => { loadOptions() },
              onChange: event => {
                const value = event?.target?.value
                if (value === CAPSULE_FOLLOW) {
                  void dispatchCommand('/pstack-profile off')
                  return
                }
                if (typeof value !== 'string' || value === CAPSULE_MISSING) return
                const choice = model.choices.find(entry => entry.value === value)
                if (!choice || typeof choice.profile !== 'string') return
                void dispatchCommand(`/pstack-profile ${choice.profile}`)
              },
            }, model.choices.map(choice => h('option', {
              key: choice.value,
              value: choice.value,
              disabled: choice.disabled,
              title: choice.label,
            }, choice.label)))),
          model.override
            ? h('span', { className: 'pstack-capsule-tag', title: t('capsuleThisSession') }, t('capsuleThisSession'))
            : null)
      }

      const rootClass = commandError === null ? 'pstack-capsule' : 'pstack-capsule pstack-capsule-error'
      const liveText = commandError === null
        ? ''
        : formatTemplate(t('capsuleSendFailed'), { error: commandError })
      return h('span', {
        className: rootClass,
        title: commandError ?? undefined,
        'data-error': commandError === null ? undefined : 'true',
      },
        h('style', null, CAPSULE_CSS),
        h('button', {
          type: 'button',
          className: 'pstack-capsule-mode',
          'aria-label': t('capsuleModeLabel'),
          'aria-pressed': mode === 'on',
          title: mode === 'on' ? t('capsuleModeOnTitle') : t('capsuleModeOffTitle'),
          disabled: busy,
          onMouseDown: event => {
            if (event && typeof event.preventDefault === 'function') event.preventDefault()
          },
          onClick: () => {
            void dispatchCommand(mode === 'on' ? '/pstack-mode off' : '/pstack-mode on')
          },
        },
          h('span', { className: 'pstack-capsule-dot', 'aria-hidden': true }),
          h('span', { className: 'pstack-capsule-word' }, 'pstack')),
        right,
        h('span', {
          className: commandError === null ? 'pstack-capsule-srOnly' : 'pstack-capsule-live',
          role: 'status',
          'aria-live': 'polite',
          title: commandError ?? undefined,
        }, liveText))
    }

    function createPstackCapsule(dispatch) {
      return function PstackCapsule(props) {
        const override = props.executeCommand
        const executeCommand = typeof override === 'function'
          ? override
          : line => dispatch(props.sessionId, line)
        return h(PstackCapsuleComponent, { ...props, executeCommand })
      }
    }

    /** The session summary the main view retains, or null; the host's global seat reports it, cwd included. */
    function selectMainViewSession(state) {
      for (const session of Object.values(state?.byId ?? {})) {
        if ((session?.retainedBy?.mainView ?? 0) > 0 && typeof session?.id === 'string') return session
      }
      return null
    }

    function ModelsPage(props) {
      const { t, view, useSessions } = props
      const session = typeof useSessions === 'function' ? useSessions(selectMainViewSession) : null
      if (view === 'summary') return t('summary')
      return h(ModelsForm, {
        t,
        sessionId: session?.id ?? null,
        sessionCwd: typeof session?.cwd === 'string' && session.cwd !== '' ? session.cwd : null,
      })
    }

    function ModelsForm({ t, sessionId, sessionCwd, compact }) {
      const [scope, setScope] = useState('user')
      const [project, setProject] = useState(null)
      const [meta, setMeta] = useState(null)
      const [attached, setAttached] = useState(null)
      const [, setRevision] = useState(0)
      const [loadError, setLoadError] = useState(null)
      const [loading, setLoading] = useState(true)
      const [nameDraft, setNameDraft] = useState('')
      const [nameIssue, setNameIssue] = useState(null)
      const [selectReset, setSelectReset] = useState(0)
      const [openRole, setOpenRole] = useState(null)
      const [manageMode, setManageMode] = useState(null)
      const [renameTarget, setRenameTarget] = useState(null)
      const [renameDraft, setRenameDraft] = useState('')
      const bootstrapped = useRef(false)
      const loadSeq = useRef(0)

      const catalog = useMemo(() => buildCatalog(meta?.routes), [meta])
      const base = attached?.base ?? EMPTY_CONFIG
      const draft = attached?.draft ?? null
      const saveState = attached?.saveState ?? null
      const restored = attached?.restored ?? false
      const dirty = draft !== null && pendingChanges(draft, base)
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
      const sessionMismatch = attached !== null && attached.context !== null
        && (attached.context.sessionId !== sessionId || attached.context.sessionCwd !== sessionCwd)
      const saveDisabled = saveBlocked({
        loading,
        saving,
        dirty,
        migration: attached?.sourceVersion === 1,
        sessionMismatch,
        activeIssues: activeRows,
        hiddenIssues,
        blankName: issues.hasBlankName,
        reservedNames: issues.reservedNames,
        paddedNames: issues.paddedNames,
      })
      const data = attached === null || meta === null ? null : {
        ...meta,
        path: attached.path,
        exists: attached.exists,
        readFailed: attached.readFailed,
        sourceVersion: attached.sourceVersion,
        error: attached.readError,
      }

      /** Draft edits go through the doc session, which owns the draft and its stored mirror. */
      function updateDraft(next) {
        attached.updateDraft(next)
      }

      async function refresh() {
        const request = loadSeq.current + 1
        loadSeq.current = request
        const current = () => loadSeq.current === request
        const captured = attached === null ? null : { path: attached.path, epoch: attached.epoch, base: attached.base }
        const requestedAt = documentRevision
        setLoading(true)
        setLoadError(null)
        try {
          const body = await fetchModels(scope, project, sessionId, sessionCwd)
          if (!current()) return
          const change = reconcileProject(project, scope, body.projects)
          if (change !== undefined) {
            setProject(change.project)
            setScope(change.scope)
            return
          }
          const query = { scope, project, sessionId, sessionCwd }
          const target = sessionFor(body.path)
          const samePath = captured !== null && captured.path === body.path
          const outcome = target.applyLoad(body, query, samePath ? captured : null, requestedAt)
          if (target !== attached) {
            if (attached !== null) attached.close()
            setAttached(target)
            setNameDraft(nextProfileName(target.draft?.profiles ?? {}))
            setNameIssue(null)
            closeInlineEdit()
          } else if (outcome.adopted) {
            if (compact) closeManageFlow(body.config?.profiles ?? EMPTY_CONFIG.profiles)
            else closeInlineEdit()
          }
          if (outcome.restored) setNameDraft(nextProfileName(target.draft?.profiles ?? {}))
          setMeta({
            projects: body.projects ?? [],
            envOverride: body.envOverride ?? null,
            shadowedBy: body.shadowedBy ?? null,
            routes: body.routes ?? [],
          })
          if (!bootstrapped.current) {
            bootstrapped.current = true
            // The server resolved this project from the forwarded session
            // cwd, so the default follows the session's workspace.
            if (!compact && scope === 'user' && project === null && typeof body.openProject === 'string' && body.openProject !== '') {
              setProject(body.openProject)
              if (body.effective?.scope === 'project') setScope('project')
            }
          }
        } catch (error) {
          if (!current()) return
          setLoadError(error)
          // In user scope a project change only feeds shadowedBy: keep the
          // pick, the draft, and the error, because the file stays the same.
          if (scope === 'user' && attached?.context?.scope === 'user') return
          const previous = attached?.context
          if (previous === undefined || previous === null || (previous.scope === scope && previous.project === project)) return
          // The revert restores the query the loaded document answers to;
          // a query that matches the session context needs no new load.
          setScope(previous.scope)
          setProject(previous.project)
        } finally {
          if (current()) setLoading(false)
        }
      }

      const loadKey = [scope, project, sessionId, sessionCwd, compact].join('\u0000')

      useEffect(() => {
        const query = { scope, project, sessionId, sessionCwd }
        if (attached !== null && meta !== null && sameQuery(attached.context, query)) {
          setLoading(false)
          return undefined
        }
        void refresh()
        return () => { loadSeq.current += 1 }
      }, [loadKey])

      useEffect(() => {
        if (attached === null) return undefined
        return attached.subscribe(() => setRevision(revision => revision + 1))
      }, [attached])

      useEffect(() => {
        if (!dirty) return undefined
        const warn = event => {
          event.preventDefault()
          event.returnValue = ''
        }
        window.addEventListener('beforeunload', warn)
        return () => window.removeEventListener('beforeunload', warn)
      }, [dirty])

      function confirmDiscard() {
        return !dirty || window.confirm(t('switchConfirm'))
      }

      function onScopeChange(next) {
        if (next === scope || saving) return
        if (!confirmDiscard()) return
        if (dirty) attached.discard()
        setScope(next)
      }

      // In user scope the project only feeds shadowedBy, so the file and the draft stay.
      function onProjectChange(next) {
        if (next === project || saving) return
        if (scope !== 'user') {
          if (!confirmDiscard()) {
            setSelectReset(count => count + 1)
            return
          }
          if (dirty) attached.discard()
        }
        setProject(next)
      }

      async function onSelectProfile(name) {
        if (name === activeProfile || busy) return false
        const applied = await attached.switchProfile(name, {
          confirm: () => window.confirm(t('profileSwitchConfirm')),
          catalog,
        })
        if (applied) closeInlineEdit()
        return applied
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
          return false
        }
        const next = withNewProfile(draft, name)
        updateDraft(next)
        setNameDraft(nextProfileName(next.profiles))
        setNameIssue(null)
        closeInlineEdit()
        return true
      }

      function onDuplicate() {
        if (activeProfile === null) return false
        const name = nameDraft.trim()
        const issue = profileNameIssue(name, draft.profiles)
        if (issue !== null) {
          setNameIssue(issue)
          return false
        }
        const next = withDuplicatedProfile(draft, name)
        updateDraft(next)
        setNameDraft(nextProfileName(next.profiles))
        setNameIssue(null)
        closeInlineEdit()
        return true
      }

      function onRename(target, value) {
        if (target === null || !Object.hasOwn(draft.profiles, target)) return false
        const name = value.trim()
        if (name === target) return false
        if (profileNameIssue(name, draft.profiles, target) !== null) return false
        const next = withRenamedProfile(draft, target, name)
        updateDraft(next)
        setNameDraft(nextProfileName(next.profiles))
        setNameIssue(null)
        closeInlineEdit()
        return true
      }

      function onDelete() {
        if (activeProfile === null) return false
        let next = withDeletedProfile(draft)
        if (contentText(next) === contentText(base)) next = withSwitchedProfile(next, base.activeProfile)
        updateDraft(next)
        setNameDraft(nextProfileName(next.profiles))
        setNameIssue(null)
        return true
      }

      function closeInlineEdit() {
        setRenameTarget(null)
        setRenameDraft('')
      }

      function onInlineRename(name) {
        setRenameTarget(name)
        setRenameDraft(name)
      }

      function onInlineRenameConfirm() {
        onRename(renameTarget, renameDraft)
      }

      function onInlineRenameCancel() {
        closeInlineEdit()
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

      function onSave() {
        if (saveDisabled) return
        void attached.save()
      }

      async function onReload() {
        if (loading || saving) return
        if (dirty) {
          if (!window.confirm(t('reloadConfirm'))) return
          attached.discard()
        }
        // A reload drops an in-progress inline flow, so it cannot confirm
        // a generated name against the draft the reload threw away.
        closeManageFlow(base.profiles)
        await refresh()
      }

      function onToggleRole(role) {
        setOpenRole(current => current === role ? null : role)
      }

      function onPickProfile(name) {
        if (name === NO_ACTIVE_PROFILE || !Object.hasOwn(draft.profiles ?? {}, name)) return
        void onSelectProfile(name).then(applied => { if (applied) closeManageFlow(draft.profiles) })
      }

      function onBudgetChange(value) {
        updateDraft(withBudget(draft, value))
      }

      function onManageNew() {
        setNameDraft(nextProfileName(draft.profiles ?? {}))
        setNameIssue(null)
        setManageMode('new')
      }

      function onManageRename() {
        if (activeProfile === null) return
        setNameDraft(activeProfile)
        setNameIssue(null)
        setManageMode('rename')
      }

      function onManageDelete() {
        if (activeProfile === null) return
        if (!window.confirm(t('deleteProfileConfirm'))) return
        if (onDelete()) setManageMode(null)
      }

      function onManageConfirm() {
        const done = manageMode === 'rename' ? onRename(activeProfile, nameDraft) : onNew()
        if (done) setManageMode(null)
      }

      function onManageCancel() {
        closeManageFlow(draft.profiles)
      }

      /** Closing the inline flow drops its row, its alert, and its input at once. */
      function closeManageFlow(profiles) {
        setManageMode(null)
        setNameIssue(null)
        setNameDraft(nextProfileName(profiles ?? {}))
        closeInlineEdit()
      }

      if (compact) {
        const status = saveStatus(t, saveState)
        return h('div', { className: 'pstack-models-root pstack-models-compact' },
          h('style', null, CSS),
          h('h2', { className: 'pstack-models-pageTitle' }, t('settingsNav')),
          data === null
            ? [
                h(StatusLine, { t, loading, loadError }),
                loadError !== null
                  ? h('button', { type: 'button', className: 'pstack-models-button', onClick: () => { void refresh() } }, t('reload'))
                  : null,
              ]
            : [
                loading || loadError !== null ? h(StatusLine, { t, loading, loadError }) : null,
                h(Notices, { t, data }),
                restored && dirty
                  ? h('p', { className: 'pstack-models-notice pstack-models-cRestored', role: 'status' }, t('draftRestored'))
                  : null,
                h('fieldset', { className: 'pstack-models-cEditors', disabled: busy },
                  h(CompactProfileCard, {
                    t, draft, activeProfile, nameDraft, nameIssue, busy, manageMode,
                    onPickProfile, onBudgetChange, onManageNew, onManageRename, onManageDelete,
                    onManageConfirm, onManageCancel, onNameDraft,
                  }),
                  h(CompactRolesCard, {
                    t, catalog, routes: activeRoutes, active: activeProfile, rows: activeRows, busy, openRole,
                    onToggleRole, onProvider, onModel, onEffort, onAddSeat, onRemoveSeat,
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
                issues.paddedNames.length > 0
                  ? h('p', { className: 'pstack-models-notice pstack-models-noticeError' },
                    `${t('namePaddedNotice')} ${issues.paddedNames.map(name => JSON.stringify(name)).join(', ')}`)
                  : null,
                h('div', { className: 'pstack-models-foot' },
                  h('div', { className: 'pstack-models-footMain' },
                    h('div', { className: 'pstack-models-footStatus' },
                      status !== null ? h('p', { key: 'status', className: status.className, role: status.role }, status.text) : null,
                      dirty
                        ? [h('span', { key: 'dot', className: 'pstack-models-footDot', 'aria-hidden': true }),
                          h('span', { key: 'dirty', className: 'pstack-models-footDirty' }, t('unsaved'))]
                        : null,
                      h('span', { className: 'pstack-models-footPath', title: data.path }, data.path)),
                    h('span', { className: 'pstack-models-footHint' }, t('applyHint'))),
                  h('div', { className: !dirty && saveDisabled ? 'pstack-models-footActions pstack-models-footIdle' : 'pstack-models-footActions' },
                    h('button', {
                      type: 'button',
                      className: 'pstack-models-button',
                      disabled: loading || saving,
                      onClick: () => { void onReload() },
                    }, t('restoreButton')),
                    h('button', {
                      type: 'button',
                      className: 'pstack-models-button pstack-models-buttonPrimary',
                      disabled: saveDisabled,
                      onClick: () => { void onSave() },
                    }, saving ? t('saving') : t('save')))),
              ])
      }

      if (data === null) {
        return h('div', { className: 'pstack-models-root' },
          h('style', null, CSS),
          h(StatusLine, { t, loading, loadError }),
          loadError !== null
            ? h('button', { type: 'button', className: 'pstack-models-button', onClick: () => { void refresh() } }, t('reload'))
            : null)
      }

      return h('div', { className: 'pstack-models-root' },
        h('style', null, CSS),
        h('div', { className: 'pstack-models-head' },
          h('h2', { className: 'pstack-models-title' }, t('pageTitle')),
          h(ScopeBar, { t, scope, project, projects: data.projects ?? [], selectReset, busy, onScopeChange, onProjectChange })),
        loading || loadError !== null ? h(StatusLine, { t, loading, loadError }) : null,
        h(Notices, { t, data }),
        restored && dirty
          ? h('div', { className: 'pstack-models-notices' },
              h('p', { className: 'pstack-models-notice', role: 'status' }, t('draftRestored')))
          : null,
        h('fieldset', { className: 'pstack-models-editors', disabled: busy },
          h(ProfileSection, {
            t, draft, activeProfile, shadowed: data.shadowedBy, nameDraft, nameIssue, busy,
            renameTarget, renameDraft,
            onSelectProfile, onNew, onDuplicate, onDelete, onNameDraft,
            onInlineRename, onRenameDraft: setRenameDraft, onInlineRenameConfirm, onInlineRenameCancel,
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
        issues.paddedNames.length > 0
          ? h('p', { className: 'pstack-models-notice pstack-models-noticeError' },
            `${t('namePaddedNotice')} ${issues.paddedNames.map(name => JSON.stringify(name)).join(', ')}`)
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
      return h('div', { className: 'pstack-models-scopeBar' },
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
              h('span', { className: 'pstack-models-srOnly' }, t('projectLabel')),
              h('select', {
                key: selectReset,
                className: 'pstack-models-select pstack-models-projectSelect',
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
      if (data.readFailed) {
        items.push(h('p', { key: 'read', className: 'pstack-models-notice pstack-models-noticeError' }, `${t('readFailed')} ${data.error}`))
      }
      if (data.sourceVersion === 1) {
        items.push(h('p', { key: 'version1', className: 'pstack-models-notice' }, t('version1Hint')))
      }
      if (items.length === 0) return null
      return h('div', { className: 'pstack-models-notices' }, items)
    }

    function ProfileSection({
      t, draft, activeProfile, shadowed, nameDraft, nameIssue, busy, renameTarget, renameDraft,
      onSelectProfile, onNew, onDuplicate, onDelete, onNameDraft,
      onInlineRename, onRenameDraft, onInlineRenameConfirm, onInlineRenameCancel,
    }) {
      const editRef = useRef(null)
      useEffect(() => {
        if (renameTarget === null) return
        editRef.current?.focus?.()
        editRef.current?.select?.()
      }, [renameTarget])
      const entries = Object.entries(draft?.profiles ?? {})
      const routes = activeProfile !== null ? draft.profiles[activeProfile].routes ?? {} : {}
      return h('section', { className: 'pstack-models-side' },
        h('div', { className: 'pstack-models-sideHead' },
          h('h3', { className: 'pstack-models-sideTitle' }, t('profilesLabel')),
          h('span', { className: 'pstack-models-sideCount' }, String(entries.length)),
          shadowed ? h('span', { className: 'pstack-models-tag' }, t('shadowedTag')) : null),
        activeProfile === null ? h('p', { className: 'pstack-models-noActive' }, t('noActiveProfile')) : null,
        h('div', { className: 'pstack-models-cards' },
          entries.map(([name]) => {
            const active = name === activeProfile
            const editing = renameTarget === name
            const editIssue = editing ? profileNameIssue(renameDraft.trim(), draft.profiles, name) : null
            return h('div', { key: name, className: active ? 'pstack-models-card pstack-models-cardActive' : 'pstack-models-card' },
              editing
                ? [h('div', { key: 'edit', className: 'pstack-models-nameRow' },
                    h('input', {
                      ref: editRef,
                      className: 'pstack-models-input',
                      value: renameDraft,
                      placeholder: t('namePlaceholder'),
                      'aria-label': t('renameProfile'),
                      disabled: busy,
                      onChange: event => onRenameDraft(event.target.value),
                      onKeyDown: event => {
                        if (event.nativeEvent?.isComposing || event.nativeEvent?.keyCode === 229) return
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          onInlineRenameConfirm()
                        }
                        else if (event.key === 'Escape') onInlineRenameCancel()
                      },
                    }),
                    h('button', {
                      type: 'button',
                      className: 'pstack-models-button',
                      disabled: busy || editIssue !== null || renameDraft.trim() === name,
                      onClick: onInlineRenameConfirm,
                    }, t('renameProfile')),
                    h('button', {
                      type: 'button',
                      className: 'pstack-models-button pstack-models-buttonGhost',
                      disabled: busy,
                      onClick: onInlineRenameCancel,
                    }, t('cancelLabel'))),
                  editIssue !== null
                    ? h('p', { key: 'issue', className: 'pstack-models-nameIssue', role: 'alert' }, t(editIssue))
                    : null]
                : h('div', { className: 'pstack-models-cardRow' },
                    h('button', {
                      type: 'button',
                      className: active ? 'pstack-models-profile pstack-models-profileActive' : 'pstack-models-profile',
                      'aria-pressed': active,
                      disabled: busy,
                      onClick: () => { void onSelectProfile(name) },
                    }, active
                      ? [h('span', { key: 'dot', className: 'pstack-models-dot', 'aria-hidden': true }),
                        h('span', { key: 'name', className: 'pstack-models-profileName' }, name)]
                      : h('span', { className: 'pstack-models-profileName' }, name)),
                    active ? h('span', { className: 'pstack-models-profileTag' }, t('activeProfile')) : null),
              active
                ? [h('p', { key: 'summary', className: 'pstack-models-cardSummary' }, profileSummary(t, routes)),
                  editing ? null : h('div', { key: 'actions', className: 'pstack-models-cardActions' },
                    h('button', { type: 'button', className: 'pstack-models-button pstack-models-buttonSmall pstack-models-buttonGhost', disabled: busy, onClick: onDuplicate }, t('duplicateProfile')),
                    h('button', { type: 'button', className: 'pstack-models-button pstack-models-buttonSmall pstack-models-buttonGhost', disabled: busy, onClick: () => onInlineRename(name) }, t('renameProfile')),
                    h('button', { type: 'button', className: 'pstack-models-button pstack-models-buttonSmall pstack-models-buttonGhost pstack-models-buttonDanger', disabled: busy, onClick: onDelete }, t('deleteProfile')))]
                : null)
          })),
        h('div', { className: 'pstack-models-nameRow' },
          h('input', {
            className: 'pstack-models-input',
            value: nameDraft,
            placeholder: t('namePlaceholder'),
            'aria-label': t('namePlaceholder'),
            disabled: busy,
            onChange: event => onNameDraft(event.target.value),
          }),
          h('button', { type: 'button', className: 'pstack-models-button', disabled: busy, onClick: onNew }, t('newProfile'))),
        nameIssue !== null
          ? h('p', { className: 'pstack-models-nameIssue', role: 'alert' }, t(nameIssue))
          : null)
    }

    function RolesTable({ t, catalog, routes, active, rows, busy, onProvider, onModel, onEffort, onAddSeat, onRemoveSeat }) {
      const issueByKey = new Map(rows.map(row => [`${row.role}\u0000${row.seat}`, row.codes]))

      function seatRow(role, row) {
        return h(RoleRow, {
          key: `${role}\u0000${row.seatIndex}`,
          t, catalog, role, row,
          first: row.seatIndex === 0,
          removable: row.removable,
          busy,
          codes: issueByKey.get(`${role}\u0000${row.seatIndex}`) ?? [],
          onProvider, onModel, onEffort, onRemoveSeat,
        })
      }

      function roleCard(role) {
        const value = routes[role]
        const seats = roleRows(role, value)
        const seatCount = Array.isArray(value) ? value.length : 1
        const limit = SEAT_LIMITS[role] ?? 1
        const full = seatCount >= limit
        const name = h('div', { className: 'pstack-models-roleName' },
          h('span', { className: 'pstack-models-roleTitle' }, t(ROLE_LABELS[role])),
          h('span', { className: 'pstack-models-roleSlug' }, role))
        if (!PANEL_ROLES.has(role)) {
          return h('div', { key: role, className: 'pstack-models-roleCard' }, name, seatRow(role, seats[0]))
        }
        return h('div', { key: role, className: 'pstack-models-roleCard pstack-models-panelCard' },
          name,
          h('div', { className: 'pstack-models-seats' },
            seats.map(row => seatRow(role, row)),
            h('div', { className: 'pstack-models-seatFoot' },
              full ? h('span', { className: 'pstack-models-seatNote' }, `${t('seatLimitNote')} ${seatCount}/${limit}`) : null,
              h('button', {
                type: 'button',
                className: 'pstack-models-button pstack-models-buttonSmall pstack-models-buttonGhost',
                disabled: full || busy,
                title: full ? t('seatLimitTitle') : undefined,
                onClick: () => onAddSeat(role),
              }, t('addSeat')))))
      }

      const groups = active === null ? [] : ROLE_GROUPS.map(group =>
        h('div', { key: group.title, className: 'pstack-models-group' },
          h('div', { className: 'pstack-models-groupHead' },
            h('h3', { className: 'pstack-models-groupTitle' }, t(group.title)),
            h('span', { className: 'pstack-models-groupCount' }, String(group.roles.length))),
          h('p', { className: 'pstack-models-groupHint' }, t(group.hint)),
          group.roles.map(role => roleCard(role))))

      return h('section', { className: 'pstack-models-main' }, groups)
    }

    function RoleRow({ t, catalog, role, row, first, removable, busy, codes, onProvider, onModel, onEffort, onRemoveSeat }) {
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

      const editor = route === null
        ? [h('span', { key: 'chip', className: 'pstack-models-inheritChip' },
            t('inheritRoute'),
            h('span', { className: 'pstack-models-inheritSlug' }, INHERIT)),
          h('button', {
            key: 'custom',
            type: 'button',
            className: 'pstack-models-button pstack-models-buttonSmall pstack-models-buttonGhost',
            'aria-label': `${label}: ${t('customRoute')}`,
            disabled: busy,
            onClick: () => onProvider(role, row, ''),
          }, t('customRoute'))]
        : [h('select', {
            key: 'provider',
            className: 'pstack-models-select pstack-models-selectProvider',
            value: providerId,
            disabled: busy,
            'aria-label': `${label}: ${t('providerColumn')}`,
            onChange: event => onProvider(role, row, event.target.value),
          }, providerOptions),
          h('select', {
            key: 'model',
            className: 'pstack-models-select pstack-models-selectModel',
            value: modelId,
            disabled: !providerChosen || busy,
            'aria-label': `${label}: ${t('modelColumn')}`,
            onChange: event => onModel(role, row, event.target.value),
          }, modelOptions),
          h('select', {
            key: 'effort',
            className: 'pstack-models-select pstack-models-selectEffort',
            value: effortId,
            disabled: !modelChosen || busy,
            'aria-label': `${label}: ${t('effortColumn')}`,
            onChange: event => onEffort(role, row, event.target.value),
          }, effortOptions)]

      return h('div', { className: 'pstack-models-seat' },
        PANEL_ROLES.has(role) ? h('span', { className: 'pstack-models-seatNo' }, `${t('seatLabel')} ${row.seatIndex + 1}`) : null,
        h('div', { className: 'pstack-models-editor' }, editor),
        removable
          ? h('button', {
              type: 'button',
              className: 'pstack-models-button pstack-models-buttonIcon pstack-models-buttonGhost',
              'aria-label': `${label}: ${t('removeSeat')}`,
              title: t('removeSeat'),
              disabled: busy,
              onClick: () => onRemoveSeat(role, row),
            }, '×')
          : null,
        codes.length > 0
          ? h('div', { className: 'pstack-models-rowIssues' },
              codes.map(code => h('span', { key: code, className: 'pstack-models-tag pstack-models-tagError' }, t(code))))
          : null)
    }

    function FooterBar({ t, path, dirty, loading, saving, saveState, saveBlocked, onSave, onReload }) {
      const status = saveStatus(t, saveState)
      return h('div', { className: 'pstack-models-footer' },
        h('div', { className: 'pstack-models-footerMain' },
          h('div', { className: 'pstack-models-footerStatus' },
            status !== null ? h('p', { className: status.className, role: status.role }, status.text) : null,
            dirty ? h('p', { className: 'pstack-models-unsaved' }, `● ${t('unsaved')}`) : null),
          h('div', { className: 'pstack-models-pathBox' },
            h('span', { className: 'pstack-models-pathLabel' }, t('filePathLabel')),
            h('span', { className: 'pstack-models-path', title: path }, path))),
        h('div', { className: 'pstack-models-footerActions' },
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

    function saveStatus(t, saveState) {
      if (saveState === null) return null
      if (saveState.kind === 'saving') return { text: t('saving'), className: 'pstack-models-statusLine', role: 'status' }
      if (saveState.kind === 'success') {
        return { text: t('saveSuccess'), className: 'pstack-models-statusLine pstack-models-statusSuccess', role: 'status' }
      }
      if (saveState.kind === 'error') {
        return { text: `${t('saveFailed')} ${saveState.text}`, className: 'pstack-models-statusLine pstack-models-statusError', role: 'alert' }
      }
      return null
    }

    function SettingsModelsSection({ t, useSessions }) {
      const session = typeof useSessions === 'function' ? useSessions(selectMainViewSession) : null
      return h(ModelsForm, {
        t,
        compact: true,
        sessionId: session?.id ?? null,
        sessionCwd: typeof session?.cwd === 'string' && session.cwd !== '' ? session.cwd : null,
      })
    }

    function SettingsSectionIcon({ size, active }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.4,
        strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, opacity: active ? 1 : 0.85,
      },
        h('path', { d: 'M8 1.8 14 5 8 8.2 2 5z' }),
        h('path', { d: 'M2 8l6 3.2L14 8' }),
        h('path', { d: 'M2 11l6 3.2L14 11' }))
    }

    function routeChip(t, value) {
      if (value === undefined || value === INHERIT) return { text: t('inheritRoute'), modifier: 'pstack-models-cChipInherit' }
      if (!isRouteObject(value)) return { text: t('invalidRoute'), modifier: 'pstack-models-cChipMuted' }
      const model = typeof value.model === 'string' ? value.model : ''
      if (model === '') return { text: t('modelPlaceholder'), modifier: 'pstack-models-cChipMuted' }
      const effort = typeof value.reasoning_effort === 'string' && value.reasoning_effort !== '' ? value.reasoning_effort : null
      return { text: effort !== null ? `${model} · ${effort}` : model, modifier: null }
    }

    function CompactProfileCard({
      t, draft, activeProfile, nameDraft, nameIssue, busy, manageMode,
      onPickProfile, onBudgetChange, onManageNew, onManageRename, onManageDelete,
      onManageConfirm, onManageCancel, onNameDraft,
    }) {
      const inputRef = useRef(null)
      useEffect(() => {
        if (manageMode === null) return
        inputRef.current?.focus?.()
        inputRef.current?.select?.()
      }, [manageMode])
      const entries = Object.entries(draft?.profiles ?? {})
      const editIssue = manageMode === null
        ? null
        : profileNameIssue(nameDraft.trim(), draft.profiles, manageMode === 'rename' ? activeProfile : undefined)
      const unchanged = manageMode === 'rename' && nameDraft.trim() === activeProfile
      const budget = activeProfile !== null ? draft.profiles[activeProfile].budget : undefined
      const budgetValue = typeof budget === 'string' ? budget : budget === undefined || budget === null ? '' : String(budget)
      const budgetOptions = [
        h('option', { key: 'unset', value: '' }, t('budgetUnset')),
        h('option', { key: 'large', value: 'large' }, t('budgetLarge')),
        h('option', { key: 'medium', value: 'medium' }, t('budgetMedium')),
        h('option', { key: 'small', value: 'small' }, t('budgetSmall')),
      ]
      if (budgetValue !== '' && !['large', 'medium', 'small'].includes(budgetValue)) {
        budgetOptions.push(h('option', { key: `custom-${budgetValue}`, value: budgetValue }, budgetValue))
      }
      const profileOptions = [
        ...(activeProfile === null
          ? [h('option', { key: 'none', value: NO_ACTIVE_PROFILE, disabled: true }, t('noActiveProfile'))]
          : []),
        ...entries.map(([name]) => h('option', { key: name, value: name }, name)),
      ]
      return h('section', null,
        h('div', { className: 'pstack-models-cLabel' }, t('compactProfilesLabel')),
        h('div', { className: 'pstack-models-cCard' },
          h('div', { className: 'pstack-models-cRow' },
            h('div', { className: 'pstack-models-cRowText' },
              h('div', { className: 'pstack-models-cRowTitle' }, t('activeProfileRowTitle')),
              h('div', { className: 'pstack-models-cRowDesc' }, t('activeProfileRowDesc'))),
            h('span', { className: 'pstack-models-cProfilePick' },
              h('span', { className: 'pstack-models-dot', 'aria-hidden': true }),
              h('select', {
                className: 'pstack-models-select pstack-models-cProfileSelect',
                value: activeProfile ?? NO_ACTIVE_PROFILE,
                disabled: busy || entries.length === 0,
                'aria-label': t('activeProfileRowTitle'),
                onChange: event => onPickProfile(event.target.value),
              }, profileOptions))),
          h('div', { className: 'pstack-models-cRow' },
            h('div', { className: 'pstack-models-cRowText' },
              h('div', { className: 'pstack-models-cRowTitle' }, t('budgetRowTitle')),
              h('div', { className: 'pstack-models-cRowDesc' }, t('budgetRowDesc'))),
            h('select', {
              className: 'pstack-models-select pstack-models-cBudgetSelect',
              value: budgetValue,
              disabled: busy || activeProfile === null,
              'aria-label': t('budgetRowTitle'),
              onChange: event => onBudgetChange(event.target.value),
            }, budgetOptions)),
          h('div', { className: 'pstack-models-cRow' },
            h('div', { className: 'pstack-models-cRowText' },
              h('div', { className: 'pstack-models-cRowTitle' }, t('manageRowTitle')),
              h('div', { className: 'pstack-models-cRowDesc' }, t('manageRowDesc'))),
            h('span', { className: 'pstack-models-cBtnSet' },
              h('button', { type: 'button', className: 'pstack-models-button pstack-models-buttonSmall', disabled: busy, onClick: onManageNew }, t('newProfile')),
              h('button', { type: 'button', className: 'pstack-models-button pstack-models-buttonSmall', disabled: busy || activeProfile === null, onClick: onManageRename }, t('renameProfile')),
              h('button', { type: 'button', className: 'pstack-models-button pstack-models-buttonSmall pstack-models-buttonDanger', disabled: busy || activeProfile === null, onClick: onManageDelete }, t('deleteProfile')))),
          manageMode !== null
            ? h('div', { className: 'pstack-models-cRow pstack-models-cManageRow' },
                h('span', { className: 'pstack-models-cManageLabel' }, manageMode === 'rename' ? t('renameProfile') : t('newProfile')),
                h('input', {
                  ref: inputRef,
                  className: 'pstack-models-input',
                  value: nameDraft,
                  placeholder: t('namePlaceholder'),
                  'aria-label': manageMode === 'rename' ? t('renameProfile') : t('newProfile'),
                  disabled: busy,
                  onChange: event => onNameDraft(event.target.value),
                  onKeyDown: event => {
                    if (event.nativeEvent?.isComposing || event.nativeEvent?.keyCode === 229) return
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      onManageConfirm()
                    }
                    else if (event.key === 'Escape') onManageCancel()
                  },
                }),
                h('button', {
                  type: 'button',
                  className: 'pstack-models-button pstack-models-buttonSmall',
                  disabled: busy || editIssue !== null || unchanged,
                  onClick: onManageConfirm,
                }, manageMode === 'rename' ? t('renameProfile') : t('newProfile')),
                h('button', {
                  type: 'button',
                  className: 'pstack-models-button pstack-models-buttonSmall pstack-models-buttonGhost',
                  disabled: busy,
                  onClick: onManageCancel,
                }, t('cancelLabel')))
            : null,
          (editIssue ?? nameIssue) !== null
            ? h('p', { className: 'pstack-models-nameIssue', role: 'alert' }, t(editIssue ?? nameIssue))
            : null))
    }

    function CompactRolesCard({
      t, catalog, routes, active, rows, busy, openRole,
      onToggleRole, onProvider, onModel, onEffort, onAddSeat, onRemoveSeat,
    }) {
      const issueByKey = new Map(rows.map(row => [`${row.role}\u0000${row.seat}`, row.codes]))

      function seatEditor(role, row) {
        return h(RoleRow, {
          key: `${role}\u0000${row.seatIndex}`,
          t, catalog, role, row,
          first: row.seatIndex === 0,
          removable: row.removable,
          busy,
          codes: issueByKey.get(`${role}\u0000${row.seatIndex}`) ?? [],
          onProvider, onModel, onEffort, onRemoveSeat,
        })
      }

      function roleRow(role) {
        const value = routes[role]
        const seats = roleRows(role, value)
        const isPanel = PANEL_ROLES.has(role)
        const seatCount = Array.isArray(value) ? value.length : 1
        const limit = SEAT_LIMITS[role] ?? 1
        const full = seatCount >= limit
        const open = openRole === role
        const stacked = isPanel && seatCount > 1
        const classes = ['pstack-models-cRole']
        if (stacked) classes.push('pstack-models-cRoleStacked')
        if (open) classes.push('pstack-models-cRoleOpen')
        const collapsedIssues = open
          ? []
          : [...new Set(seats.flatMap(row => issueByKey.get(`${role}\u0000${row.seatIndex}`) ?? []))]
        const chips = seats.map((row, index) => {
          const chip = routeChip(t, row.value)
          return h('span', {
            key: `${row.seatIndex}\u0000chip`,
            className: chip.modifier === null ? 'pstack-models-cChip' : `pstack-models-cChip ${chip.modifier}`,
          },
            isPanel ? h('span', { className: 'pstack-models-cChipNo' }, String(index + 1)) : null,
            chip.text)
        })
        const chevron = h('svg', {
          className: 'pstack-models-chev', viewBox: '0 0 10 10', 'aria-hidden': true,
          fill: 'none', stroke: 'currentColor', strokeWidth: 1.6,
          strokeLinecap: 'round', strokeLinejoin: 'round',
        }, h('path', { d: 'M2 3.4 5 6.4 8 3.4' }))
        return h('div', { key: role, className: classes.join(' ') },
          h('button', {
            type: 'button',
            className: 'pstack-models-cRoleHead',
            'aria-expanded': open,
            onClick: () => onToggleRole(role),
          },
            h('span', { className: 'pstack-models-cRoleText' },
              h('span', { className: 'pstack-models-cRoleName' },
                h('span', { className: 'pstack-models-cRoleNameText' }, t(ROLE_LABELS[role])),
                isPanel ? h('span', { className: 'pstack-models-cSeatsBadge' }, `${seatCount} ${t('seatCount')}`) : null),
              h('span', { className: 'pstack-models-cRoleSlug' }, role)),
            h('span', { className: stacked ? 'pstack-models-cRoute pstack-models-cRouteStacked' : 'pstack-models-cRoute' },
              chips,
              chevron)),
          !open && collapsedIssues.length > 0
            ? h('div', { className: 'pstack-models-cRoleIssues' },
                collapsedIssues.map(code => h('span', { key: code, className: 'pstack-models-tag pstack-models-tagError' }, t(code))))
            : null,
          open
            ? h('div', { className: 'pstack-models-cBody' },
                h('div', { className: 'pstack-models-cCaps' },
                  h('span', null, t('providerColumn')),
                  h('span', null, t('modelColumn')),
                  h('span', null, t('effortColumn'))),
                seats.map(row => seatEditor(role, row)),
                isPanel
                  ? h('button', {
                      type: 'button',
                      className: 'pstack-models-button pstack-models-cAddSeat',
                      disabled: full || busy,
                      title: full ? t('seatLimitTitle') : undefined,
                      onClick: () => onAddSeat(role),
                    }, `＋ ${t('addSeat')}`)
                  : null)
            : null)
      }

      return h('section', null,
        h('div', { className: 'pstack-models-cLabel' }, t('rolesSectionLabel')),
        h('p', { className: 'pstack-models-cHint' }, t('rolesSectionHint')),
        active === null
          ? h('p', { className: 'pstack-models-noActive' }, t('noActiveProfile'))
          : h('div', { className: 'pstack-models-cCard' }, ROLE_ORDER.map(role => roleRow(role))))
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register('pstack.models', { en, zh }))
        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: '@tanyun/pstack-dsh#pstack-dsh',
          locale: 'pstack.models',
        }, ModelsPage))
        const navT = ctx.locale.bind('pstack.models')
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'pstack-models',
          order: 100,
          label: () => navT('settingsNav'),
          locale: 'pstack.models',
        }, SettingsModelsSection))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: 'pstack-models',
          locale: 'pstack.models',
        }, SettingsSectionIcon))
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'pstack-capsule',
          order: 100,
          locale: 'pstack.models',
        }, createPstackCapsule((sessionId, line) => ctx.remote.commands.execute(sessionId, line, []))))
      },
      helpers: {
        ROLE_ORDER,
        PANEL_ROLES,
        SEAT_LIMITS,
        EMPTY_CONFIG,
        NO_ACTIVE_PROFILE,
        canonical,
        clone,
        nextProfileName,
        profileNameIssue,
        withSwitchedProfile,
        withNewProfile,
        withDuplicatedProfile,
        withRenamedProfile,
        withDeletedProfile,
        withBudget,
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
        reconcileProject,
        staleSavedStatus,
      },
    }
  },
})
