import { Source, SourceInfo, SourceIntents, ContentRating, Request, Response, SearchRequest, PagedResults, SourceManga, Chapter, ChapterDetails, HomeSection } from '@paperback/types'
import { normalizeText, sourceDocumentUrl } from '../shared/Urls'
import { mangaFireApiUrl, mangaFireDecrypted } from './Signing'
import { SiteKeys, mangaFireScriptUrl, mangaFireSiteKeys } from './SiteKeys'
import { mangaFireSections, mangaFireTrendingCards, mangaFireGenres } from './Browsing'
import { MANGAFIRE_BASE, mangaFireHid, mangaFireChapterId, mangaFireList, mangaFireCard, mangaFireDetails, mangaFireChapter, mangaFirePages } from './Parsing'
import { DiscoveryCache } from '../shared/discovery/Cache'
import { GenreCache } from '../shared/discovery/Genres'
import { DiscoveryPage, createDiscoveryPage } from '../shared/discovery/Page'
import { loadDiscoverySections } from '../shared/discovery/Sections'

export const MangaFireInfo: SourceInfo = {
  name: 'MangaFire', version: '0.4.0', icon: 'mangafire.png', author: 'Lorenzo',
  description: 'Self-owned MangaFire source', websiteBaseURL: 'https://mangafire.to',
  contentRating: ContentRating.MATURE, sourceTags: [],
  intents: SourceIntents.MANGA_CHAPTERS | SourceIntents.HOMEPAGE_SECTIONS | SourceIntents.CLOUDFLARE_BYPASS_REQUIRED
}

function assertMangaFireAccess(response: Response, target: string): void {
  if (response.status === 403) throw new Error('MangaFire rejected this request. It may want a browser check, or its request signature changed. Open the source website in Paperback, then retry.')
  if (response.status === 404) throw new Error(`MangaFire no longer has ${target}. Refresh this manga and its chapter list.`)
  if (response.status < 200 || response.status >= 300) throw new Error(`MangaFire HTTP ${response.status} at ${target}`)
}

function mangaFireEncrypted(response: Response): boolean {
  return Object.entries(response.headers ?? {}).some(([name, value]) => name.toLowerCase() === 'x-enc' && String(value) === '1')
}

function responseBytes(response: Response): Uint8Array {
  if (!response.rawData) throw new Error('Paperback did not provide the MangaFire response bytes')
  return Uint8Array.from(App.createByteArray(response.rawData))
}

export class MangaFire extends Source {
  private readonly discovery = new DiscoveryCache<DiscoveryPage>()
  private readonly genres = new GenreCache(MANGAFIRE_BASE)
  private keys?: Promise<SiteKeys>
  requestManager = App.createRequestManager({
    requestsPerSecond: 6, requestTimeout: 25000,
    interceptor: {
      interceptRequest: async (request: Request): Promise<Request> => {
        request.headers = { ...(request.headers || {}), Accept: 'application/json', Referer: MANGAFIRE_BASE + '/', 'X-Requested-With': 'XMLHttpRequest' }
        return request
      },
      interceptResponse: async (response: Response): Promise<Response> => response
    }
  })

  async getCloudflareBypassRequestAsync(): Promise<Request> { return App.createRequest({ url: MANGAFIRE_BASE, method: 'GET' }) }

  protected async api(path: string, parameters: Record<string, string | number> = {}): Promise<unknown> {
    const pending = this.siteKeys()
    let keys = await pending
    let response = await this.get(mangaFireApiUrl(path, parameters, keys))
    // The website replaces its keys daily, so a running app can hold retired ones.
    if (response.status === 403 && response.data?.includes('"key_retired"')) {
      if (this.keys === pending) this.keys = undefined
      keys = await this.siteKeys()
      response = await this.get(mangaFireApiUrl(path, parameters, keys))
    }
    assertMangaFireAccess(response, path)
    const body = mangaFireEncrypted(response) ? mangaFireDecrypted(responseBytes(response), keys) : response.data ?? ''
    try { return JSON.parse(body) as unknown } catch (_) { throw new Error(`MangaFire returned a browser challenge or invalid JSON at ${path}`) }
  }

  private get(url: string): Promise<Response> { return this.requestManager.schedule(App.createRequest({ url, method: 'GET' }), 1) }

  private siteKeys(): Promise<SiteKeys> {
    if (this.keys) return this.keys
    const pending = this.loadSiteKeys()
    this.keys = pending
    pending.catch(() => { if (this.keys === pending) this.keys = undefined })
    return pending
  }

  private async loadSiteKeys(): Promise<SiteKeys> {
    const home = await this.get(MANGAFIRE_BASE + '/')
    assertMangaFireAccess(home, 'the home page')
    const script = await this.get(mangaFireScriptUrl(home.data ?? ''))
    assertMangaFireAccess(script, 'the signing script')
    return mangaFireSiteKeys(script.data ?? '')
  }

  async getSearchResults(query: SearchRequest, metadata: { page?: number; previousIds?: string[]; query?: SearchRequest } | undefined): Promise<PagedResults> {
    query = metadata?.query ?? query
    const page = Math.max(1, Math.min(1000, Math.floor(Number(metadata?.page) || 1)))
    const title = normalizeText(query?.title)
    const parameters: Record<string, string | number> = { page, limit: 30, 'order[chapter_updated_at]': 'desc' }
    if (title) { parameters.keyword = title; delete parameters['order[chapter_updated_at]']; parameters['order[relevance]'] = 'desc' }
    for (const [tags, key] of [[query.includedTags, 'genres_in'], [query.excludedTags, 'genres_ex']] as const) {
      if (tags?.length) {
        if (tags.some(tag => !/^\d+$/.test(tag.id))) throw new Error('Invalid MangaFire genre selection')
        tags.forEach((tag, index) => { parameters[`${key}[${index}]`] = tag.id })
      }
    }
    const results = await this.catalog(parameters, page, metadata?.previousIds)
    if (results.metadata && (query.includedTags?.length || query.excludedTags?.length)) results.metadata = { ...results.metadata, query }
    return results
  }

  private async catalog(parameters: Record<string, string | number>, page: number, previousIds?: string[]): Promise<PagedResults> {
    return createDiscoveryPage(await this.catalogPage(parameters, page, previousIds))
  }

  private async catalogPage(parameters: Record<string, string | number>, page: number, previousIds?: string[]): Promise<DiscoveryPage> {
    const list = mangaFireList(await this.api('/titles', parameters))
    if (list.page !== page) throw new Error('MangaFire repeated the wrong catalog page')
    const results = list.items.map(mangaFireCard)
    if (!results.length && list.hasNext) throw new Error('MangaFire returned an incomplete catalog page')
    const ids = results.map(result => result.mangaId)
    if (page > 1 && ids.length && ids.length === previousIds?.length && ids.every((id, index) => id === previousIds[index])) {
      throw new Error('MangaFire repeated the previous catalog page')
    }
    return { results, metadata: list.hasNext ? { page: page + 1, previousIds: ids } : undefined }
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const { genres, ...details } = mangaFireDetails(this.cheerio, await this.api(`/titles/${mangaFireHid(mangaId)}`), mangaId)
    const tags = genres.length ? [App.createTagSection({ id: 'genres', label: 'Genres', tags: genres.map(genre => App.createTag(genre)) })] : []
    return App.createSourceManga({ id: mangaId, mangaInfo: App.createMangaInfo({ ...details, tags }) })
  }

  async getChapters(mangaId: string): Promise<Chapter[]> {
    const hid = mangaFireHid(mangaId)
    const found = new Map<string, ReturnType<typeof mangaFireChapter>>()
    for (let page = 1; page <= 250; page++) {
      const list = mangaFireList(await this.api(`/titles/${hid}/chapters`, { language: 'en', order: 'desc', limit: 200, page, with_total: 1 }))
      if (list.page !== page) throw new Error('MangaFire chapter pagination did not finish')
      const before = found.size
      for (const item of list.items) {
        const chapter = mangaFireChapter(item, mangaId)
        if (!found.has(chapter.id)) found.set(chapter.id, chapter)
      }
      if (list.hasNext && found.size === before) throw new Error('MangaFire repeated an empty or duplicate chapter page')
      if (!list.hasNext) {
        if (!found.size) throw new Error('MangaFire has no English chapters for this manga')
        if (found.size !== list.total) throw new Error(`Incomplete MangaFire chapter list: ${found.size} of ${list.total}`)
        return [...found.values()].sort((a, b) => b.chapNum - a.chapNum)
          .map((chapter, index, chapters) => App.createChapter({ ...chapter, sortingIndex: chapters.length - index }))
      }
    }
    throw new Error('MangaFire chapter pagination exceeded its limit')
  }

  async getChapterDetails(mangaId: string, chapterId: string): Promise<ChapterDetails> {
    const pages = mangaFirePages(await this.api(`/chapters/${mangaFireChapterId(chapterId)}`), mangaId, chapterId)
    return App.createChapterDetails({ id: chapterId, mangaId, pages })
  }

  async getHomePageSections(callback: (section: HomeSection) => void): Promise<void> {
    return loadDiscoverySections(mangaFireSections.map(section => ({ ...section, containsMoreItems: section.id !== 'daily' })), callback,
      () => this.genres.prepare(() => this.fetchGenres()),
      id => this.discoveryPage(id, 1))
  }
  async getViewMoreItems(id: string, metadata: { page?: number; previousIds?: string[] } | undefined): Promise<PagedResults> {
    const page = Math.max(1, Math.min(1000, Math.floor(Number(metadata?.page) || 1)))
    return createDiscoveryPage(await this.discoveryPage(id, page, metadata?.previousIds))
  }

  private async discoveryPage(id: string, page: number, previousIds?: string[]): Promise<DiscoveryPage> {
    const section = mangaFireSections.find(section => section.id === id)
    if (!section) throw new Error('Unknown MangaFire home section')
    const load = async () => id === 'daily'
      ? { results: mangaFireTrendingCards(await this.api('/titles/top', { type: 'trending', days: 1, limit: 30 })) }
      : this.catalogPage({ page, limit: 30, [`order[${section.order}]`]: 'desc' }, page, previousIds)
    return page > 1 ? await load() : await this.discovery.load(id, load)
  }
  async getSearchTags() {
    const genres = await this.loadGenres()
    return [App.createTagSection({ id: 'genres', label: 'Genres', tags: genres.map(tag => App.createTag(tag)) })]
  }
  private loadGenres() { return this.genres.load(() => this.fetchGenres()) }
  private async fetchGenres() { return mangaFireGenres(await this.api('/filter-options')) }
  getMangaShareUrl(mangaId: string): string { return sourceDocumentUrl(mangaId, MANGAFIRE_BASE) }
}
