import type {
  GraphQLResponse,
  PeopleQueryResult,
  CompaniesQueryResult,
  LinkedInProfileData,
  LinkedInCompanyData,
  DuplicateCheckResult,
  TwentyLinks,
} from '../types';
import {
  cleanPersonName,
  companyNameKeys,
  getHost,
  getLinkedInKind,
  getLinkedInSlug,
  personNameKey,
} from './matching';

// GraphQL Queries - Using correct Links composite field structure
// Links type has: primaryLinkUrl, primaryLinkLabel, secondaryLinks
// Person and company lookups are built from the workspace schema (see
// personSelection / companySelection), so a workspace that turned off an
// optional standard field (jobTitle, city...) does not break them.
const SEARCH_PEOPLE = `
  query SearchPeople($filter: PersonFilterInput) {
    people(filter: $filter, first: 10) {
      edges {
        node {
          id
          name {
            firstName
            lastName
          }
          jobTitle
          company {
            id
            name
          }
        }
      }
    }
  }
`;

const SEARCH_COMPANIES = `
  query SearchCompanies($filter: CompanyFilterInput) {
    companies(filter: $filter, first: 10) {
      edges {
        node {
          id
          name
          domainName {
            primaryLinkUrl
          }
        }
      }
    }
  }
`;

const UPDATE_PERSON = `
  mutation UpdatePerson($id: UUID!, $input: PersonUpdateInput!) {
    updatePerson(id: $id, data: $input) {
      id
    }
  }
`;

const UPDATE_COMPANY = `
  mutation UpdateCompany($id: UUID!, $input: CompanyUpdateInput!) {
    updateCompany(id: $id, data: $input) {
      id
    }
  }
`;

const CREATE_PERSON = `
  mutation CreatePerson($input: PersonCreateInput!) {
    createPerson(data: $input) {
      id
    }
  }
`;

const CREATE_COMPANY = `
  mutation CreateCompany($input: CompanyCreateInput!) {
    createCompany(data: $input) {
      id
    }
  }
`;

const CREATE_NOTE = `
  mutation CreateNote($input: NoteCreateInput!) {
    createNote(data: $input) {
      id
    }
  }
`;

const CREATE_NOTE_TARGET = `
  mutation CreateNoteTarget($input: NoteTargetCreateInput!) {
    createNoteTarget(data: $input) {
      id
    }
  }
`;

// Lists the fields a create or update input accepts in this workspace
const INPUT_FIELDS_QUERY = `
  query InputFields($name: String!) {
    __type(name: $name) {
      inputFields {
        name
      }
    }
  }
`;

// File uploads (served from /metadata)
const CREATE_FILE_UPLOAD = `
  mutation CreateFileUpload(
    $filename: String!
    $size: Float!
    $fieldMetadataUniversalIdentifier: String
  ) {
    createFileUpload(
      filename: $filename
      size: $size
      fileFolder: FilesField
      fieldMetadataUniversalIdentifier: $fieldMetadataUniversalIdentifier
    ) {
      fileId
      uploadUrl
      contentType
    }
  }
`;

const COMPLETE_FILE_UPLOAD = `
  mutation CompleteFileUpload($fileId: String!) {
    completeFileUpload(fileId: $fileId) {
      id
    }
  }
`;

// Standard Person.avatarFile field, the same in every Twenty workspace
const PERSON_AVATAR_FILE_FIELD_UNIVERSAL_IDENTIFIER =
  '20202020-a7c9-4e3d-8f1b-2d5a6b7c8e9f';

// Title of the note that holds values the workspace has no field for
const NOTE_TITLE = 'From LinkedIn';

// Fields a record is still created with when the full input is rejected
const ESSENTIAL_FIELDS = new Set(['name', 'linkedinLink']);

// One scraped value and the standard field it belongs in.
// Values whose field the workspace lacks go to the record's note as
// "label: noteValue" instead; a null noteValue drops them.
type FieldValue = {
  field: string | null; // null: no standard field, always goes to the note
  label: string;
  value: unknown;
  noteValue?: string | null;
};

type RecordKind = 'person' | 'company';

// Fields read back from Twenty; optional ones are absent when the workspace lacks them
type PersonRecord = {
  id: string;
  name: { firstName: string; lastName: string };
  jobTitle?: string | null;
  companyId?: string | null;
  linkedinLink?: TwentyLinks | null;
  avatarUrl?: string | null;
  avatarFile?: Array<{ fileId: string }> | null;
};

type CompanyRecord = {
  id: string;
  name: string;
  aka?: string | null;
  website?: string | null;
  domainName?: TwentyLinks | null;
  linkedinLink?: TwentyLinks | null;
};

// Companies are matched locally against a cached list, refreshed this often
const COMPANY_CACHE_MS = 5 * 60 * 1000;
const MAX_COMPANY_PAGES = 100; // 20,000 companies

// Labels of fields an update can fill (shown to the user) and the field each writes
const PERSON_FIELD_BY_LABEL: Record<string, string> = {
  LinkedIn: 'linkedinLink',
  Company: 'companyId',
  'Job title': 'jobTitle',
  Photo: 'avatarFile',
};
const COMPANY_FIELD_BY_LABEL: Record<string, string> = {
  LinkedIn: 'linkedinLink',
  Website: 'domainName',
};

const RECORD_TYPES: Record<RecordKind, {
  createInput: string;
  updateInput: string;
  createMutation: string;
  updateMutation: string;
  createKey: string;
  updateKey: string;
}> = {
  person: {
    createInput: 'PersonCreateInput',
    updateInput: 'PersonUpdateInput',
    createMutation: CREATE_PERSON,
    updateMutation: UPDATE_PERSON,
    createKey: 'createPerson',
    updateKey: 'updatePerson',
  },
  company: {
    createInput: 'CompanyCreateInput',
    updateInput: 'CompanyUpdateInput',
    createMutation: CREATE_COMPANY,
    updateMutation: UPDATE_COMPANY,
    createKey: 'createCompany',
    updateKey: 'updateCompany',
  },
};

export class TwentyApiClient {
  private baseUrl: string;
  private token: string | null = null;
  // Input fields per GraphQL input type, read once per client
  private inputFieldsCache = new Map<string, Promise<Set<string> | null>>();
  private companiesCache: { loadedAt: number; companies: Promise<CompanyRecord[]> } | null = null;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  setToken(token: string) {
    this.token = token;
  }

  // Upload a profile photo into the person's avatarFile field.
  // Twenty (2.22+) uploads in three steps: createFileUpload returns a one-time
  // upload URL, the bytes are PUT there, then completeFileUpload finalizes it.
  // Returns the value to store in avatarFile, or null if any step fails.
  async uploadProfileImage(
    imageUrl: string,
    filename: string
  ): Promise<Array<{ fileId: string; label: string }> | null> {
    console.log('[Twenty] Starting image upload from:', imageUrl);

    try {
      const response = await fetch(imageUrl);
      if (!response.ok) {
        console.error('[Twenty] Failed to fetch image:', response.status, response.statusText);
        return null;
      }

      const blob = await response.blob();
      console.log('[Twenty] Image fetched, size:', blob.size, 'type:', blob.type);

      const createResult = await this.graphqlRequest<{
        createFileUpload: { fileId: string; uploadUrl: string; contentType: string };
      }>(
        CREATE_FILE_UPLOAD,
        {
          filename,
          size: blob.size,
          fieldMetadataUniversalIdentifier: PERSON_AVATAR_FILE_FIELD_UNIVERSAL_IDENTIFIER,
        },
        '/metadata'
      );

      const target = createResult.data?.createFileUpload;
      if (createResult.errors?.length || !target) {
        console.error('[Twenty] createFileUpload failed:', createResult.errors);
        return null;
      }

      const putResponse = await fetch(target.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': target.contentType },
        body: blob,
      });

      if (!putResponse.ok) {
        console.error('[Twenty] Failed to upload image:', putResponse.status);
        return null;
      }

      const completeResult = await this.graphqlRequest<{
        completeFileUpload: { id: string };
      }>(COMPLETE_FILE_UPLOAD, { fileId: target.fileId }, '/metadata');

      const file = completeResult.data?.completeFileUpload;
      if (completeResult.errors?.length || !file) {
        console.error('[Twenty] completeFileUpload failed:', completeResult.errors);
        return null;
      }

      console.log('[Twenty] Image uploaded successfully, fileId:', file.id);
      return [{ fileId: file.id, label: filename }];
    } catch (error) {
      console.error('[Twenty] Error uploading image:', error);
      return null;
    }
  }

  // Records live on /graphql; workspace and file operations on /metadata
  private async graphqlRequest<T>(
    query: string,
    variables?: Record<string, unknown>,
    endpoint: '/graphql' | '/metadata' = '/graphql'
  ): Promise<GraphQLResponse<T>> {
    if (!this.token) {
      throw new Error('No authentication token set');
    }

    const response = await fetch(`${this.baseUrl}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.token}`,
      },
      body: JSON.stringify({ query, variables }),
    });

    if (!response.ok) {
      // Some setups answer GraphQL errors with a 4xx status; return those as
      // GraphQL errors so callers can read them (and the create fallback runs)
      const body = await response.json().catch(() => null);
      if (body?.errors?.length) {
        return body;
      }
      throw new Error(`HTTP error: ${response.status}`);
    }

    return response.json();
  }

  // Fields an input type accepts in this workspace. A workspace can turn off
  // standard fields (e.g. city) or the whole Notes object, so only fields
  // listed here are written. Returns null when the type does not exist, and
  // also when the schema could not be read (then nothing is filtered).
  private getInputFields(typeName: string): Promise<Set<string> | null> {
    let fields = this.inputFieldsCache.get(typeName);
    if (!fields) {
      fields = this.graphqlRequest<{ __type: { inputFields: Array<{ name: string }> } | null }>(
        INPUT_FIELDS_QUERY,
        { name: typeName }
      ).then((result) => {
        if (result.errors?.length) throw new Error(result.errors[0].message);
        const type = result.data?.__type;
        return type ? new Set(type.inputFields.map((field) => field.name)) : null;
      });
      // Read the schema again next time instead of caching a failed request
      fields.catch(() => this.inputFieldsCache.delete(typeName));
      this.inputFieldsCache.set(typeName, fields);
    }
    return fields.catch(() => null);
  }

  private async hasInputField(typeName: string, field: string): Promise<boolean> {
    const fields = await this.getInputFields(typeName);
    return !fields || fields.has(field);
  }

  // Split values into a mutation input (fields this workspace has) and
  // "Key: Value" note lines (everything else)
  private async splitValues(
    typeName: string,
    values: FieldValue[]
  ): Promise<{ input: Record<string, unknown>; noteLines: string[] }> {
    const fields = await this.getInputFields(typeName);
    const input: Record<string, unknown> = {};
    const noteLines: string[] = [];

    for (const item of values) {
      if (item.value === undefined || item.value === null || item.value === '') continue;

      if (item.field && (!fields || fields.has(item.field))) {
        input[item.field] = item.value;
      } else {
        const line = this.toNoteLine(item);
        if (line) noteLines.push(line);
      }
    }

    return { input, noteLines };
  }

  private toNoteLine(item: FieldValue): string | null {
    if (item.noteValue === null) return null;
    const text = item.noteValue ?? String(item.value);
    return text ? `${item.label}: ${text}` : null;
  }

  // Create a record without failing on optional fields: if the full input is
  // rejected, retry with the essentials and move the rest to the note
  private async createRecord(
    kind: RecordKind,
    values: FieldValue[]
  ): Promise<{ id: string; noteLines: string[] }> {
    const type = RECORD_TYPES[kind];
    const { input, noteLines } = await this.splitValues(type.createInput, values);

    const result = await this.graphqlRequest<Record<string, { id: string }>>(
      type.createMutation,
      { input }
    );
    const created = result.data?.[type.createKey];
    if (!result.errors?.length && created) {
      return { id: created.id, noteLines };
    }

    console.warn(`[Twenty] ${type.createKey} rejected, retrying with essential fields:`, result.errors);

    const essentialInput = Object.fromEntries(
      Object.entries(input).filter(([field]) => ESSENTIAL_FIELDS.has(field))
    );
    const movedLines = values
      .filter((item) => item.field && item.field in input && !ESSENTIAL_FIELDS.has(item.field))
      .map((item) => this.toNoteLine(item))
      .filter((line): line is string => !!line);

    const retry = await this.graphqlRequest<Record<string, { id: string }>>(
      type.createMutation,
      { input: essentialInput }
    );
    const retried = retry.data?.[type.createKey];
    if (retry.errors?.length || !retried) {
      throw new Error(retry.errors?.[0]?.message || result.errors?.[0]?.message || `Failed to create ${kind}`);
    }

    return { id: retried.id, noteLines: [...noteLines, ...movedLines] };
  }

  // Attach "Key: Value" lines to a record as a note. Never throws: when the
  // workspace has no Notes object, or anything else fails, the lines are dropped.
  private async addNote(kind: RecordKind, recordId: string, lines: string[]): Promise<void> {
    if (!lines.length) return;

    try {
      const noteFields = await this.getInputFields('NoteCreateInput');
      const targetFields = await this.getInputFields('NoteTargetCreateInput');
      if (!noteFields || !targetFields) {
        console.log('[Twenty] No notes in this workspace, dropping:', lines);
        return;
      }

      // 2.x uses targetPersonId / targetCompanyId; earlier versions personId / companyId
      const capitalized = kind === 'person' ? 'Person' : 'Company';
      const targetField = [`target${capitalized}Id`, `${kind}Id`].find((field) =>
        targetFields.has(field)
      );
      if (!targetField) {
        console.log('[Twenty] Notes cannot be attached to', kind, ', dropping:', lines);
        return;
      }

      const noteInput: Record<string, unknown> = { title: NOTE_TITLE };
      if (noteFields.has('bodyV2')) {
        noteInput.bodyV2 = { markdown: lines.join('\n\n') };
      }

      const note = await this.graphqlRequest<{ createNote: { id: string } }>(CREATE_NOTE, {
        input: noteInput,
      });
      const noteId = note.data?.createNote?.id;
      if (note.errors?.length || !noteId) {
        console.warn('[Twenty] Could not create note:', note.errors);
        return;
      }

      const target = await this.graphqlRequest<{ createNoteTarget: { id: string } }>(
        CREATE_NOTE_TARGET,
        { input: { noteId, [targetField]: recordId } }
      );
      if (target.errors?.length) {
        console.warn('[Twenty] Could not attach note:', target.errors);
      }
    } catch (error) {
      console.warn('[Twenty] Error adding note:', error);
    }
  }

  // ---------------------------------------------------------------------------
  // Lookups. Only fields this workspace has are selected.

  private async personSelection(): Promise<string> {
    const fields = await this.getInputFields(RECORD_TYPES.person.updateInput);
    const optional: Array<[string, string]> = [
      ['jobTitle', 'jobTitle'],
      ['companyId', 'companyId'],
      ['linkedinLink', 'linkedinLink { primaryLinkUrl }'],
      ['avatarUrl', 'avatarUrl'],
      ['avatarFile', 'avatarFile { fileId }'],
    ];
    return [
      'id',
      'name { firstName lastName }',
      ...optional.filter(([field]) => fields?.has(field)).map(([, selection]) => selection),
    ].join(' ');
  }

  private async companySelection(): Promise<string> {
    const fields = await this.getInputFields(RECORD_TYPES.company.updateInput);
    const optional: Array<[string, string]> = [
      ['aka', 'aka'],
      ['website', 'website'],
      ['domainName', 'domainName { primaryLinkUrl }'],
      ['linkedinLink', 'linkedinLink { primaryLinkUrl }'],
    ];
    return [
      'id',
      'name',
      ...optional.filter(([field]) => fields?.has(field)).map(([, selection]) => selection),
    ].join(' ');
  }

  private async queryPeople(filter: Record<string, unknown>, first = 20): Promise<PersonRecord[]> {
    const query = `query FindPeople($filter: PersonFilterInput) {
      people(filter: $filter, first: ${first}) { edges { node { ${await this.personSelection()} } } }
    }`;
    const result = await this.graphqlRequest<{ people: { edges: Array<{ node: PersonRecord }> } }>(
      query,
      { filter }
    );
    if (result.errors?.length) throw new Error(result.errors[0].message);
    return result.data?.people.edges.map((edge) => edge.node) || [];
  }

  // Filter matching a Links field that points at this LinkedIn slug. Twenty
  // stores URLs as typed: with or without "www.", a trailing "/", encoded or not.
  private linkedInFilter(url: string): Record<string, unknown> | null {
    const slug = getLinkedInSlug(url);
    const kind = getLinkedInKind(url);
    if (!slug || !kind) return null;

    const encoded = encodeURIComponent(slug).toLowerCase();
    const slugs = [...new Set([slug, encoded])].map((value) => this.escapeLike(value));
    return {
      or: slugs.flatMap((value) => [
        { linkedinLink: { primaryLinkUrl: { ilike: `%/${kind}/${value}` } } },
        { linkedinLink: { primaryLinkUrl: { ilike: `%/${kind}/${value}/%` } } },
        { linkedinLink: { primaryLinkUrl: { ilike: `%/${kind}/${value}?%` } } },
      ]),
    };
  }

  async findPersonByLinkedInUrl(linkedinUrl: string): Promise<PersonRecord | null> {
    if (!(await this.hasInputField(RECORD_TYPES.person.updateInput, 'linkedinLink'))) return null;
    const filter = this.linkedInFilter(linkedinUrl);
    if (!filter) return null;

    const slug = getLinkedInSlug(linkedinUrl);
    const people = await this.queryPeople(filter, 5);
    return people.find((p) => getLinkedInSlug(p.linkedinLink?.primaryLinkUrl) === slug) || null;
  }

  // Same person by name. Twenty records often carry credentials or middle
  // names ("Austin Jude" / "Stanion, AICP"), so candidates are fetched by last
  // name and compared on first word of first name + last word of last name.
  // A record linked to a different LinkedIn profile is someone else.
  async findPersonByName(
    firstName: string,
    lastName: string,
    linkedinUrl?: string
  ): Promise<PersonRecord | null> {
    const key = personNameKey(firstName, lastName);
    if (!key) return null;

    const lastWord = cleanPersonName(lastName).split(' ').filter(Boolean).pop() || lastName;
    const people = await this.queryPeople(
      { name: { lastName: { ilike: `%${this.escapeLike(lastWord)}%` } } },
      50
    );

    const slug = getLinkedInSlug(linkedinUrl);
    return (
      people.find((p) => {
        if (personNameKey(p.name.firstName, p.name.lastName) !== key) return false;
        const theirSlug = getLinkedInSlug(p.linkedinLink?.primaryLinkUrl);
        return !theirSlug || !slug || theirSlug === slug;
      }) || null
    );
  }

  // All companies, read once every few minutes and matched locally: names on
  // LinkedIn rarely equal the CRM name exactly ("Spokane Transit" vs
  // "Spokane Transit Authority (STA)"), and ilike cannot compare normalized names.
  private loadCompanies(): Promise<CompanyRecord[]> {
    const fresh = this.companiesCache && Date.now() - this.companiesCache.loadedAt < COMPANY_CACHE_MS;
    if (fresh) return this.companiesCache!.companies;

    const companies = (async () => {
      const selection = await this.companySelection();
      const query = `query AllCompanies($after: String) {
        companies(first: 200, after: $after) {
          edges { node { ${selection} } }
          pageInfo { hasNextPage endCursor }
        }
      }`;
      const all: CompanyRecord[] = [];
      let after: string | null = null;
      for (let page = 0; page < MAX_COMPANY_PAGES; page++) {
        const result: GraphQLResponse<{
          companies: {
            edges: Array<{ node: CompanyRecord }>;
            pageInfo: { hasNextPage: boolean; endCursor: string | null };
          };
        }> = await this.graphqlRequest(query, { after });
        if (result.errors?.length) throw new Error(result.errors[0].message);
        const data = result.data!.companies;
        all.push(...data.edges.map((edge) => edge.node));
        if (!data.pageInfo.hasNextPage) break;
        after = data.pageInfo.endCursor;
      }
      console.log('[Twenty] Loaded companies for matching:', all.length);
      return all;
    })();

    companies.catch(() => {
      this.companiesCache = null;
    });
    this.companiesCache = { loadedAt: Date.now(), companies };
    return companies;
  }

  private forgetCompanies() {
    this.companiesCache = null;
  }

  // Best existing company for what LinkedIn shows: same LinkedIn page, then
  // same website, then the same name, acronym or "aka"
  async matchCompany(hint: {
    name?: string;
    linkedinUrl?: string;
    website?: string;
  }): Promise<{ company: CompanyRecord; matchedBy: string } | null> {
    const companies = await this.loadCompanies();

    const slug = getLinkedInSlug(hint.linkedinUrl);
    if (slug) {
      const company = companies.find((c) => getLinkedInSlug(c.linkedinLink?.primaryLinkUrl) === slug);
      if (company) return { company, matchedBy: 'linkedin' };
    }

    const host = getHost(hint.website);
    if (host) {
      const company = companies.find(
        (c) => getHost(c.domainName?.primaryLinkUrl) === host || getHost(c.website) === host
      );
      if (company) return { company, matchedBy: 'website' };
    }

    if (hint.name) {
      const [fullKey, ...otherKeys] = companyNameKeys(hint.name);
      if (!fullKey) return null;

      // Exact name first, then any name the company is known by. Records
      // already tied to another LinkedIn page are skipped.
      const available = companies.filter((c) => {
        const theirSlug = getLinkedInSlug(c.linkedinLink?.primaryLinkUrl);
        return !slug || !theirSlug || theirSlug === slug;
      });
      const byName = available.find((c) => companyNameKeys(c.name)[0] === fullKey);
      if (byName) return { company: byName, matchedBy: 'name' };

      const wanted = new Set([fullKey, ...otherKeys]);
      const byAlias = available.filter((c) =>
        companyNameKeys(c.name, c.aka).some((key) => wanted.has(key))
      );
      // An acronym shared by several companies says nothing
      if (byAlias.length === 1) return { company: byAlias[0], matchedBy: 'name' };
      if (byAlias.length > 1) {
        console.log('[Twenty] Several companies match', hint.name, byAlias.map((c) => c.name));
      }
    }

    return null;
  }

  // The person's company: an existing one when it can be matched; a new one
  // only when the profile links to the company's LinkedIn page, so a stray
  // word from the page (a mutual connection, pronouns) never becomes a company
  private async resolveCompany(
    data: LinkedInProfileData
  ): Promise<{ id: string; name: string; created: boolean } | null> {
    if (!data.currentCompany && !data.currentCompanyLinkedInUrl) return null;

    const match = await this.matchCompany({
      name: data.currentCompany,
      linkedinUrl: data.currentCompanyLinkedInUrl,
    });

    if (match) {
      const { company } = match;
      // Remember the company's LinkedIn page for next time
      if (data.currentCompanyLinkedInUrl && !company.linkedinLink?.primaryLinkUrl) {
        await this.updateFields('company', company.id, [
          this.linkedInValue(data.currentCompanyLinkedInUrl),
        ]).catch((error) => console.warn('[Twenty] Could not add company LinkedIn:', error));
        this.forgetCompanies();
      }
      console.log('[Twenty] Company matched by', match.matchedBy, ':', company.name);
      return { id: company.id, name: company.name, created: false };
    }

    if (!data.currentCompany || !data.currentCompanyLinkedInUrl) {
      console.log('[Twenty] No company match, not creating one from:', data.currentCompany);
      return null;
    }

    console.log('[Twenty] Creating company:', data.currentCompany);
    const { id } = await this.createRecord('company', [
      { field: 'name', label: 'Name', value: data.currentCompany },
      this.linkedInValue(data.currentCompanyLinkedInUrl),
    ]);
    this.forgetCompanies();
    return { id, name: data.currentCompany, created: true };
  }

  private linkedInValue(url: string): FieldValue {
    return {
      field: 'linkedinLink',
      label: 'LinkedIn',
      value: { primaryLinkUrl: url, primaryLinkLabel: 'LinkedIn' },
      noteValue: url,
    };
  }

  // ---------------------------------------------------------------------------
  // Duplicate check: the record this page belongs to, and what an update would add

  async checkDuplicate(
    pageType: RecordKind,
    linkedinUrl: string,
    scraped?: LinkedInProfileData | LinkedInCompanyData | null
  ): Promise<DuplicateCheckResult> {
    if (pageType === 'person') {
      const data = scraped?.type === 'person' ? scraped : undefined;
      let record = await this.findPersonByLinkedInUrl(linkedinUrl);
      let matchedBy = 'linkedin';
      if (!record && data) {
        record = await this.findPersonByName(data.firstName, data.lastName, linkedinUrl);
        matchedBy = 'name';
      }
      if (!record) return { exists: false };

      return {
        exists: true,
        record: { id: record.id, type: 'person' },
        matchedBy,
        missing: data ? await this.missingPersonFields(record, data) : [],
      };
    }

    const data = scraped?.type === 'company' ? scraped : undefined;
    const match = await this.matchCompany({
      linkedinUrl,
      name: data?.name,
      website: data?.website,
    });
    if (!match) return { exists: false };

    return {
      exists: true,
      record: { id: match.company.id, type: 'company' },
      matchedBy: match.matchedBy,
      missing: data ? await this.missingCompanyFields(match.company, data) : [],
    };
  }

  // Labels of the empty fields LinkedIn can fill, for the "Update" button
  private async missingPersonFields(record: PersonRecord, data: LinkedInProfileData): Promise<string[]> {
    const fields = await this.getInputFields(RECORD_TYPES.person.updateInput);
    const has = (field: string) => !fields || fields.has(field);
    const missing: string[] = [];

    if (has('linkedinLink') && !record.linkedinLink?.primaryLinkUrl) missing.push('LinkedIn');
    if (has('companyId') && !record.companyId && (data.currentCompany || data.currentCompanyLinkedInUrl)) {
      // Only offered when the company can be found or safely created
      const canResolve =
        !!data.currentCompanyLinkedInUrl ||
        !!(await this.matchCompany({ name: data.currentCompany }).catch(() => null));
      if (canResolve) missing.push('Company');
    }
    if (has('jobTitle') && !record.jobTitle && data.headline) missing.push('Job title');
    const hasPhoto = !!record.avatarUrl || !!record.avatarFile?.length;
    if (has('avatarFile') && !hasPhoto && data.profileImageUrl) missing.push('Photo');

    return missing;
  }

  private async missingCompanyFields(record: CompanyRecord, data: LinkedInCompanyData): Promise<string[]> {
    const fields = await this.getInputFields(RECORD_TYPES.company.updateInput);
    const has = (field: string) => !fields || fields.has(field);
    const missing: string[] = [];

    if (has('linkedinLink') && !record.linkedinLink?.primaryLinkUrl) missing.push('LinkedIn');
    const hasWebsite = !!record.domainName?.primaryLinkUrl || !!record.website;
    if (has('domainName') && !hasWebsite && data.website) missing.push('Website');

    return missing;
  }

  // ---------------------------------------------------------------------------
  // Create and update

  // Person values, mapped to the standard fields of a default Twenty workspace
  private async buildPersonValues(
    data: LinkedInProfileData,
    typeName: string,
    options: { company: boolean; photo: boolean } = { company: true, photo: true }
  ): Promise<FieldValue[]> {
    // If the company cannot be found or created, its name goes to the note
    let companyId: string | undefined;
    if (options.company && (data.currentCompany || data.currentCompanyLinkedInUrl)) {
      try {
        const company = await this.resolveCompany(data);
        companyId = company?.id;
      } catch (error) {
        console.error('[Twenty] Error finding/creating company:', error);
      }
    }

    // Only upload the photo when the workspace can store it
    let avatarFile: Array<{ fileId: string; label: string }> | undefined;
    if (options.photo && data.profileImageUrl && (await this.hasInputField(typeName, 'avatarFile'))) {
      avatarFile =
        (await this.uploadProfileImage(
          data.profileImageUrl,
          `${data.firstName}-${data.lastName}-profile.jpg`
        )) ?? undefined;
    }

    return [
      {
        field: 'name',
        label: 'Name',
        value: { firstName: data.firstName, lastName: data.lastName },
        noteValue: `${data.firstName} ${data.lastName}`.trim(),
      },
      this.linkedInValue(data.linkedinUrl),
      { field: 'jobTitle', label: 'Job title', value: data.headline },
      { field: 'city', label: 'Location', value: data.location },
      { field: 'avatarFile', label: 'Photo', value: avatarFile, noteValue: null },
      companyId
        ? { field: 'companyId', label: 'Company', value: companyId, noteValue: data.currentCompany }
        : { field: null, label: 'Company', value: data.currentCompany },
    ];
  }

  // Company values, mapped to the standard fields of a default Twenty workspace
  private buildCompanyValues(data: LinkedInCompanyData): FieldValue[] {
    return [
      { field: 'name', label: 'Name', value: data.name },
      this.linkedInValue(data.linkedinUrl),
      {
        field: 'domainName',
        label: 'Website',
        value: data.website ? { primaryLinkUrl: data.website, primaryLinkLabel: '' } : undefined,
        noteValue: data.website,
      },
      {
        field: 'employees',
        label: 'Employees',
        value: data.employeeCount ? this.parseEmployeeCount(data.employeeCount) : undefined,
        noteValue: data.employeeCount,
      },
      { field: null, label: 'Industry', value: data.industry },
      { field: null, label: 'Description', value: data.description },
    ];
  }

  async createPerson(data: LinkedInProfileData): Promise<{ id: string }> {
    const values = await this.buildPersonValues(data, RECORD_TYPES.person.createInput);
    const { id, noteLines } = await this.createRecord('person', values);
    await this.addNote('person', id, noteLines);
    return { id };
  }

  async createCompany(data: LinkedInCompanyData): Promise<{ id: string }> {
    const { id, noteLines } = await this.createRecord('company', this.buildCompanyValues(data));
    this.forgetCompanies();
    await this.addNote('company', id, noteLines);
    return { id };
  }

  // Write only the given values, skipping fields the workspace lacks
  private async updateFields(kind: RecordKind, id: string, values: FieldValue[]): Promise<string[]> {
    const type = RECORD_TYPES[kind];
    const { input } = await this.splitValues(type.updateInput, values);
    if (!Object.keys(input).length) return [];

    const result = await this.graphqlRequest<Record<string, { id: string }>>(type.updateMutation, {
      id,
      input,
    });
    if (result.errors?.length) throw new Error(result.errors[0].message);
    return Object.keys(input);
  }

  // Fill the record's empty fields from LinkedIn. Fields that already hold a
  // value (a job title typed by hand, another company) are left alone.
  // Returns the labels of what was added.
  async updateRecordWithLinkedInData(
    id: string,
    type: RecordKind,
    data: LinkedInProfileData | LinkedInCompanyData
  ): Promise<string[]> {
    if (type !== data.type) return [];

    if (data.type === 'person') {
      const [record] = await this.queryPeople({ id: { eq: id } }, 1);
      if (!record) throw new Error('Record not found in Twenty');
      const missing = await this.missingPersonFields(record, data);
      if (!missing.length) return [];

      const values = await this.buildPersonValues(data, RECORD_TYPES.person.updateInput, {
        company: missing.includes('Company'),
        photo: missing.includes('Photo'),
      });
      const wanted = new Set(missing.map((label) => PERSON_FIELD_BY_LABEL[label]));
      const written = await this.updateFields(
        'person',
        id,
        values.filter((value) => value.field && wanted.has(value.field))
      );
      return missing.filter((label) => written.includes(PERSON_FIELD_BY_LABEL[label]));
    }

    const match = (await this.loadCompanies()).find((c) => c.id === id);
    const missing = match ? await this.missingCompanyFields(match, data) : ['LinkedIn', 'Website'];
    const wanted = new Set(missing.map((label) => COMPANY_FIELD_BY_LABEL[label]));
    const written = await this.updateFields(
      'company',
      id,
      this.buildCompanyValues(data).filter((value) => value.field && wanted.has(value.field))
    );
    this.forgetCompanies();
    return missing.filter((label) => written.includes(COMPANY_FIELD_BY_LABEL[label]));
  }

  async testConnection(): Promise<boolean> {
    try {
      // Simple query to test if the connection works (only served on /metadata)
      const result = await this.graphqlRequest<{ currentWorkspace: { id: string } }>(
        `query { currentWorkspace { id } }`,
        undefined,
        '/metadata'
      );
      return !result.errors?.length && !!result.data?.currentWorkspace;
    } catch {
      return false;
    }
  }

  // Search for records by name
  async searchRecords(
    query: string,
    type: 'person' | 'company'
  ): Promise<Array<{ id: string; name: string; subtitle?: string; type: 'person' | 'company' }>> {
    if (type === 'person') {
      const result = await this.graphqlRequest<PeopleQueryResult>(SEARCH_PEOPLE, {
        filter: {
          or: [
            { name: { firstName: { ilike: `%${query}%` } } },
            { name: { lastName: { ilike: `%${query}%` } } },
          ],
        },
      });

      if (result.errors?.length) {
        throw new Error(result.errors[0].message);
      }

      return (result.data?.people.edges || []).map((edge) => ({
        id: edge.node.id,
        name: `${edge.node.name.firstName} ${edge.node.name.lastName}`,
        subtitle: edge.node.jobTitle || edge.node.company?.name || undefined,
        type: 'person' as const,
      }));
    } else {
      const result = await this.graphqlRequest<CompaniesQueryResult>(SEARCH_COMPANIES, {
        filter: {
          name: { ilike: `%${query}%` },
        },
      });

      if (result.errors?.length) {
        throw new Error(result.errors[0].message);
      }

      return (result.data?.companies.edges || []).map((edge) => ({
        id: edge.node.id,
        name: edge.node.name,
        subtitle: edge.node.domainName?.primaryLinkUrl || undefined,
        type: 'company' as const,
      }));
    }
  }

  // ilike treats % and _ as wildcards; escape them for an exact match
  private escapeLike(value: string): string {
    return value.replace(/[\\%_]/g, '\\$&');
  }

  private parseEmployeeCount(countStr: string): number | undefined {
    // Parse employee count strings like "1,001-5,000 employees" or "10K+ employees"
    const match = countStr.match(/(\d+(?:,\d{3})*(?:\.\d+)?)\s*([KkMm])?/);
    if (match) {
      const base = parseFloat(match[1].replace(/,/g, ''));
      const multiplier = match[2]?.toLowerCase() === 'm' ? 1_000_000 : match[2] ? 1_000 : 1;
      return Math.round(base * multiplier);
    }
    return undefined;
  }
}
