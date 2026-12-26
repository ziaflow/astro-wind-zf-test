import {defineArrayMember, defineField, defineType} from 'sanity'

export const postType = defineType({
  name: 'post',
  title: 'Blog Post',
  type: 'document',
  initialValue: {
    authors: [
      {_type: 'reference', _key: 'jeremy-sanchez', _ref: '414218e0-bad0-4713-b24f-8b3dce44c2c0'},
    ],
    editorNotes: [
      'Confirm Jeremy actually authored this post; replace the default for other authors.',
      'Reader question and existing URL checked:',
      'Original value and claim evidence (primary source + date, or illustrative):',
      'Draft: PENDING | Rendered preview: PENDING | Live page: PENDING',
      'Preview URL and evidence (canonical, title/H1, alt, links, Article JSON-LD):',
      'Human approval (exact Sanity revision, editor and date):',
      'Live evidence (HTTP, indexability, canonical, sitemap):',
    ].join('\n'),
  },
  description:
    'Editorial checklist: verify real experience, claims and sources, useful internal links, author accuracy, image alt text, metadata and dates. Record evidence or not-applicable decisions in Editor Notes; approval is a human decision.',
  fields: [
    defineField({
      name: 'title',
      title: 'Title',
      type: 'string',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'slug',
      title: 'Slug',
      type: 'slug',
      options: {source: 'title'},
      description:
        'Use an evergreen slug for new posts. Preserve published URLs unless a redirect is approved.',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'publishedAt',
      title: 'Published at',
      type: 'datetime',
      // Drafts have no publication date. Require one only when the editor marks a post approved.
      validation: (rule) =>
        rule.custom((value, context) => {
          if (context.document?.editorialStatus === 'approved' && !value) {
            return 'Set the publication date before approving this post.'
          }
          return true
        }),
    }),
    defineField({
      name: 'mainImage',
      title: 'Main Image',
      type: 'image',
      options: {hotspot: true},
      fields: [
        defineField({
          name: 'alt',
          title: 'Alternative text',
          type: 'string',
          description:
            'Describe what this meaningful image shows in context. Leave decorative images empty. Do not copy the article title unless it really describes the image.',
        }),
      ],
    }),
    defineField({
      name: 'authors',
      title: 'Authors',
      type: 'array',
      description:
        'Confirm the actual author before publishing; change the default for other writers.',
      of: [defineArrayMember({type: 'reference', to: [{type: 'author'}]})],
    }),
    defineField({
      name: 'category',
      title: 'Category',
      type: 'string',
      description: 'e.g., Marketing Automation, SEO, Web Development',
    }),
    defineField({
      name: 'tags',
      title: 'Topic tags',
      type: 'array',
      of: [defineArrayMember({type: 'string'})],
      options: {layout: 'tags'},
      description: 'Reader-facing labels for this article, not meta keywords.',
      validation: (rule) => rule.unique(),
    }),
    defineField({
      name: 'body',
      title: 'Body Content',
      type: 'array',
      description:
        'The article title supplies H1. Start body sections at H2. Existing blocks are never rewritten automatically.',
      of: [
        defineArrayMember({
          type: 'block',
          // Preserve the deployed link annotation, including existing relative internal links.
          marks: {
            annotations: [
              defineArrayMember({
                name: 'link',
                type: 'object',
                title: 'Link',
                fields: [
                  defineField({
                    name: 'href',
                    type: 'url',
                    title: 'Link',
                    validation: (rule) =>
                      rule.uri({allowRelative: true, scheme: ['http', 'https', 'mailto', 'tel']}),
                  }),
                ],
              }),
            ],
          },
          styles: [
            {title: 'Normal', value: 'normal'},
            {title: 'Heading 2', value: 'h2'},
            {title: 'Heading 3', value: 'h3'},
            {title: 'Heading 4', value: 'h4'},
            {title: 'Heading 5', value: 'h5'},
            {title: 'Heading 6', value: 'h6'},
            {title: 'Quote', value: 'blockquote'},
          ],
        }),
      ],
      validation: (rule) =>
        rule.custom(
          (blocks) =>
            !blocks?.some(
              (block) =>
                typeof block === 'object' &&
                block !== null &&
                '_type' in block &&
                block._type === 'block' &&
                'style' in block &&
                block.style === 'h1',
            ) ||
            'The title already supplies H1. Change body H1 blocks to H2 or lower before publishing; review legacy headings manually.',
        ),
    }),
    defineField({
      name: 'seoTitle',
      title: 'SEO title (optional)',
      type: 'string',
      description:
        'Used for the HTML title and social metadata. The visible H1 and Article headline remain the article title. Leave empty to use the article title.',
      validation: (rule) =>
        rule
          .max(60)
          .warning(
            'Consider a concise title around 60 characters; display depends on width and Google may rewrite it.',
          ),
    }),
    defineField({
      name: 'lastReviewedAt',
      title: 'Substantive editorial review date (optional)',
      type: 'datetime',
      description:
        'Set manually only after a substantive accuracy/source review. Shown as Updated and used for Article dateModified. Do not change for spelling, formatting or automated saves.',
      validation: (rule) =>
        rule.custom((value, context) => {
          if (!value) return true
          const reviewed = Date.parse(value)
          const published = context.document?.publishedAt
          if (!Number.isFinite(reviewed)) return 'Enter a valid review date.'
          if (reviewed > Date.now()) return 'A completed editorial review cannot be in the future.'
          if (typeof published === 'string' && reviewed < Date.parse(published))
            return 'Review date must not precede publication.'
          return true
        }),
    }),
    defineField({
      name: 'seoDescription',
      title: 'SEO Meta Description (Excerpt)',
      type: 'text',
      description:
        'A useful, accurate summary used in HTML metadata and Article JSON-LD. Length is editorial guidance; Google may rewrite or truncate snippets.',
      rows: 3,
      validation: (rule) =>
        rule
          .max(160)
          .warning(
            'Consider a concise summary around 160 characters; this is not a guaranteed Google display limit.',
          ),
    }),
    defineField({
      name: 'editorialStatus',
      title: 'Editorial Review Status',
      type: 'string',
      options: {
        list: [
          {title: '🤖 Drafted by AI Agent', value: 'ai_drafted'},
          {title: '🔍 In Editorial Fact-Check', value: 'in_editor_review'},
          {title: '✅ Ready for Jeremy Review', value: 'ready_for_human_review'},
          {title: '🚀 Approved for Publication', value: 'approved'},
        ],
        layout: 'radio',
      },
      initialValue: 'ai_drafted',
    }),
    defineField({
      name: 'editorNotes',
      title: 'Editor Notes & Review Checklist',
      type: 'text',
      rows: 4,
      description:
        'Record primary sources or label illustrations. Keep draft, rendered preview and live checks separate and unverified checks pending. Human approval applies to the exact revision. Do not paste confidential material.',
    }),
    defineField({
      name: 'targetKeywords',
      title: 'Target Search Keywords',
      type: 'array',
      of: [{type: 'string'}],
      description: 'Internal research notes only. These do not become HTML meta keywords.',
    }),
  ],
})
