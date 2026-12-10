export const TERMS_VERSION = '2026-11-v1';
export const TERMS_STORAGE_KEY = 'pm_terms_accepted_v1';

export interface StoredTermsAcceptance {
  version: string;
  acceptedAt: string;
}

export interface TermsSection {
  id: string;
  title: string;
  paragraphs?: string[];
  bullets?: string[];
  numbered?: string[];
  closingParagraphs?: string[];
  subsections?: Array<{
    id: string;
    title: string;
    paragraphs?: string[];
    bullets?: string[];
    numbered?: string[];
  }>;
}

export function isTermsAcceptanceValid(
  record: unknown,
  requiredVersion: string = TERMS_VERSION,
): boolean {
  if (!record || typeof record !== 'object') return false;
  const candidate = record as Partial<StoredTermsAcceptance>;
  return (
    candidate.version === requiredVersion &&
    typeof candidate.acceptedAt === 'string' &&
    candidate.acceptedAt.trim().length > 0
  );
}

export function readStoredTermsAcceptance(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(TERMS_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return isTermsAcceptanceValid(parsed, TERMS_VERSION);
  } catch {
    return false;
  }
}

export function saveStoredTermsAcceptance(): StoredTermsAcceptance {
  const payload: StoredTermsAcceptance = {
    version: TERMS_VERSION,
    acceptedAt: new Date().toISOString(),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(TERMS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors in restricted contexts
    }
  }
  return payload;
}

export const TERMS_INTRO_PARAGRAPHS = [
  'Welcome to Project Market. These Terms & Conditions govern your access to and use of our website, services, order forms, payments, and digital document deliveries.',
  'By registering, accessing our website, placing an order, or completing a payment, you acknowledge that you have read, understood, and agreed to these Terms & Conditions.',
  'If you do not agree, please do not use our services.',
];

export const TERMS_SECTIONS: TermsSection[] = [
  {
    id: 'about-project-market',
    title: '1. ABOUT PROJECT MARKET',
    paragraphs: [
      'Project Market is an online platform offering customised digital document preparation and formatting services.',
      'Our services may include:',
    ],
    bullets: [
      'Academic project reports',
      'Research papers and document formatting',
      'Resumes and professional portfolios',
      'Custom PDF documents',
      'Other document-related services displayed on our website',
    ],
    closingParagraphs: [
      "Documents are prepared manually according to the customer's submitted requirements and the scope of the accepted order.",
      'Project Market reserves the right to accept, reject, suspend, or cancel an order where necessary, subject to applicable law.',
    ],
  },
  {
    id: 'customer-registration',
    title: '2. CUSTOMER REGISTRATION AND INFORMATION',
    paragraphs: ['Customers may be required to provide:'],
    bullets: [
      'Full name',
      'Valid email address',
      'Enrollment number, where required for academic project orders',
      'Institution, course, subject, and project requirements, where applicable',
      'Other information reasonably necessary to complete the requested service',
    ],
    closingParagraphs: [
      'Customers are responsible for ensuring that all submitted information is accurate, complete, lawful, and up to date.',
      'Project Market is not responsible for errors resulting from incorrect, incomplete, misleading, or outdated information supplied by customers.',
      "Customers must not submit another person's personal information without appropriate authority or consent.",
    ],
  },
  {
    id: 'accuracy-disclaimer',
    title: '3. ACCURACY AND VERIFICATION DISCLAIMER',
    paragraphs: [
      'Project Market is a document preparation and formatting service, not an independent fact-checking, certification, investigation, or verification agency.',
    ],
    numbered: [
      'Project Market does not guarantee that every fact, statistic, reference, quotation, source, claim, or third-party material supplied by a customer is accurate, authentic, complete, current, or independently verified.',
      'Unless expressly agreed in writing, Project Market does not independently authenticate every source or verify every factual statement included in a document.',
      'Customers are responsible for reviewing and verifying the accuracy, authenticity, relevance, and suitability of information submitted for their orders.',
      'Customers must not knowingly submit fabricated, fraudulent, misleading, unlawful, or deceptive information.',
      'Project Market does not represent that a document is officially certified, institutionally approved, legally verified, or guaranteed to achieve a particular academic or professional result.',
    ],
    closingParagraphs: [
      'This section does not authorise Project Market to knowingly create or distribute false, fraudulent, or unlawful material.',
    ],
  },
  {
    id: 'customer-content-copyright',
    title: '4. CUSTOMER CONTENT AND COPYRIGHT RESPONSIBILITY',
    paragraphs: [
      'Customers may submit text, images, logos, photographs, research materials, references, documents, or other content for use in their orders.',
      'By submitting such material, the customer confirms that:',
    ],
    numbered: [
      'They own the content or have obtained the necessary licences, permissions, and authorisations to use it.',
      "Their submitted material does not unlawfully infringe another person's copyright, trademark, privacy, or other legal rights.",
      'They have the authority to request the reproduction, editing, formatting, or inclusion of the submitted material.',
      'They will not knowingly request the creation or distribution of infringing, pirated, plagiarised, or otherwise unlawful content.',
    ],
    closingParagraphs: [
      'Project Market does not claim ownership of customer-owned content merely because it is submitted for document preparation.',
      'Customers remain responsible for obtaining permissions and resolving rights-related issues concerning their submitted materials.',
    ],
  },
  {
    id: 'prohibited-content',
    title: '5. COPYRIGHT, INTELLECTUAL PROPERTY AND PROHIBITED CONTENT',
    paragraphs: [
      'Project Market does not knowingly support copyright infringement, plagiarism, piracy, or unauthorised reproduction of protected material.',
      'Customers must not use the platform to request:',
    ],
    bullets: [
      'Unauthorised reproduction of copyrighted books, articles, reports, or publications.',
      'Pirated educational materials or commercial documents.',
      'Plagiarised academic submissions.',
      'Unauthorised use of protected logos, photographs, artwork, or branding.',
      'Fake certificates, forged documents, fabricated records, or fraudulent identification.',
      'Content intended to deceive, defraud, harass, threaten, or unlawfully harm another person.',
      'Any other content prohibited by applicable law.',
    ],
    closingParagraphs: [
      'Project Market may refuse, suspend, remove, or cancel an order involving suspected infringement, misuse, or unlawful activity.',
      'Nothing in this document grants customers permission to use third-party intellectual property without authorisation.',
    ],
  },
  {
    id: 'takedown-procedure',
    title: '6. COPYRIGHT COMPLAINT AND TAKEDOWN PROCEDURE',
    paragraphs: [
      'If a copyright owner or authorised representative believes that material displayed or distributed through Project Market infringes their rights, they may submit a written complaint through the contact details published on our website.',
      'A complaint should include:',
    ],
    bullets: [
      'Name and contact information of the complainant.',
      'Identification of the copyrighted work.',
      'Identification of the allegedly infringing material and its location, such as an order or document reference.',
      'An explanation of the claimed infringement.',
      'Evidence of ownership or authority to act on behalf of the rights holder.',
      "A declaration that the information supplied is accurate to the best of the complainant's knowledge.",
    ],
    closingParagraphs: [
      'Upon receiving a sufficiently detailed complaint, Project Market may review the matter, temporarily restrict access to disputed material, request further information, contact the customer, or remove the material where appropriate.',
      'Project Market will handle complaints in accordance with applicable law and any legally required timelines or procedures.',
      'Submitting a complaint does not automatically establish infringement, and Project Market may request additional evidence before taking a final decision.',
    ],
  },
  {
    id: 'academic-integrity',
    title: '7. ACADEMIC INTEGRITY',
    paragraphs: [
      'Project Market may provide document preparation, formatting, structuring, editing, and research-support services.',
      "Customers are responsible for complying with their institution's academic rules, examination regulations, plagiarism policies, and submission requirements.",
      'Customers must not use Project Market to obtain fraudulent academic credentials, fabricate research results, impersonate another student, or misrepresent authorship.',
      'Project Market does not guarantee grades, marks, examination results, institutional acceptance, publication, or academic approval.',
      "Customers should independently review their institution's rules before submitting any document prepared with our assistance.",
    ],
  },
  {
    id: 'order-placement',
    title: '8. ORDER PLACEMENT AND ACCEPTANCE',
    numbered: [
      'Customers must select the appropriate service and submit the required order information.',
      'Customers should review all requirements before submitting an order.',
      'Orders may require manual review before acceptance.',
      'An order is not considered accepted merely because a customer submits an enquiry or completes a form.',
      'Order acceptance and production commencement will be communicated through the website, email, or another designated communication channel.',
      'Project Market may request clarification or additional information before starting production.',
    ],
  },
  {
    id: 'pricing-and-payments',
    title: '9. PRICING AND PAYMENTS',
    numbered: [
      'Prices will be displayed or communicated before payment.',
      'Customers must pay using the payment methods made available on the website.',
      'Orders may require successful payment before production begins.',
      'Customers must not attempt fraudulent, unauthorised, reversed, or manipulated payments.',
      'Any applicable taxes or additional charges will be handled according to applicable law.',
      "Payment processing may be subject to the payment provider's own terms and conditions.",
    ],
    closingParagraphs: [
      'Project Market reserves the right to correct genuine pricing or technical errors before accepting an order, subject to applicable law.',
    ],
  },
  {
    id: 'manual-production',
    title: '10. MANUAL PRODUCTION AND DELIVERY',
    paragraphs: [
      'Project Market currently follows a manual document preparation and review process.',
      'The general process may include:',
    ],
    numbered: [
      'Customer submits an order.',
      'Customer provides the required information.',
      'Payment is completed.',
      'Project Market reviews and accepts the order.',
      'Document preparation begins.',
      'The completed document undergoes an internal review.',
      'The document is approved for delivery.',
      'The customer receives access to the final digital document.',
    ],
    closingParagraphs: [
      "Estimated delivery timelines will be communicated according to the order's complexity and requirements.",
      'Delivery may be delayed by incomplete information, customer response delays, technical issues, or circumstances beyond reasonable control.',
      'Project Market does not guarantee an exact delivery time unless expressly confirmed for the relevant order.',
    ],
  },
  {
    id: 'review-and-revisions',
    title: '11. DOCUMENT REVIEW AND REVISIONS',
    numbered: [
      'Customers should review their submitted requirements before production begins.',
      'Reasonable corrections relating to an error attributable to Project Market may be requested.',
      'Changes involving new topics, additional chapters, substantial restructuring, additional pages, or requirements not included in the original order may be treated as additional work and may involve additional charges.',
      'Customers must provide clear and specific revision requests.',
      'Revision requests must be made within the period communicated for the relevant order.',
      'Project Market may reject revision requests that involve unlawful content, copyright infringement, academic fraud, or work outside the agreed service scope.',
    ],
    closingParagraphs: [
      'A revision policy does not remove any statutory rights available to customers.',
    ],
  },
  {
    id: 'no-refund-policy',
    title: '12. NO-REFUND AND CANCELLATION POLICY',
    paragraphs: [
      'Project Market provides customised, made-to-order digital services. Each order may require individual time, research, preparation, formatting, and administrative work.',
    ],
    subsections: [
      {
        id: 'general-no-refund',
        title: '12.1 General No-Refund Rule',
        numbered: [
          'Payments for customised orders are generally non-refundable once production has commenced, except where a refund or other remedy is required by applicable law.',
          'Customers cannot request refunds merely because they change their minds, lose interest, change their preferences, or no longer require the document.',
          'Customers cannot demand refunds because they selected the wrong service or supplied incorrect requirements.',
          'Customers must carefully review their order details and requirements before making payment.',
          'Once a completed document has been delivered and accepted, change-of-mind refund requests will generally not be accepted.',
        ],
      },
      {
        id: 'cancellation-requests',
        title: '12.2 Cancellation Requests',
        numbered: [
          'Customers must contact Project Market to request cancellation.',
          'Cancellation requests will be assessed according to the actual production stage and applicable law.',
          'Once substantial work has commenced, cancellation requests based solely on a change of mind will generally not qualify for a refund.',
          "Delays caused by a customer's failure to provide required information or respond to clarification requests do not automatically entitle the customer to a refund.",
          'Any cancellation charges will comply with applicable consumer protection requirements.',
        ],
      },
      {
        id: 'limited-refund',
        title: '12.3 Limited Refund and Remedy Circumstances',
        paragraphs: [
          'Despite the general no-refund rule, appropriate refunds or other remedies may be provided where required by applicable law, including circumstances where:',
        ],
        bullets: [
          'Project Market is unable to deliver an accepted and paid order.',
          'A customer is charged more than once for the same order.',
          'Payment is deducted but the corresponding order cannot be created or fulfilled.',
          'A delivered service has a material deficiency that Project Market fails to resolve appropriately.',
          'The delivered document materially differs from the agreed order requirements and the issue cannot reasonably be corrected.',
          'A refund or other remedy is required by applicable law or an order of a competent authority.',
        ],
      },
      {
        id: 'failed-duplicate-payments',
        title: '12.4 Failed and Duplicate Payments',
        paragraphs: [
          'Verified duplicate payments and eligible failed-payment cases will be investigated.',
          'Where a refund is approved or legally required, it will generally be processed through the original payment method wherever possible.',
          "Actual crediting times may depend on the payment gateway and the customer's bank.",
          "Project Market will never require a customer's UPI PIN, banking password, or OTP to process a refund.",
        ],
      },
      {
        id: 'customer-acknowledgement',
        title: '12.5 Customer Acknowledgement',
        paragraphs: [
          'By placing an order and completing payment, customers acknowledge that they are purchasing a customised digital service and that change-of-mind cancellations generally do not qualify for refunds once production has commenced.',
          'This policy does not override mandatory consumer rights or remedies under applicable Indian law.',
        ],
      },
    ],
  },
  {
    id: 'limitation-of-liability',
    title: '13. LIMITATION OF LIABILITY',
    paragraphs: ['To the maximum extent permitted by applicable law:'],
    numbered: [
      'Project Market is not responsible for inaccuracies originating from information, references, materials, or instructions supplied by customers or third parties.',
      'Project Market does not guarantee academic success, professional outcomes, institutional approval, publication, or acceptance of a document.',
      "Project Market is not responsible for losses caused by a customer's unauthorised use, modification, distribution, or submission of delivered documents.",
      'Project Market is not responsible for interruptions caused by third-party platforms, payment providers, internet connectivity, or events beyond reasonable control.',
      'Project Market will not be liable for indirect or consequential losses to the extent such exclusion is legally permitted.',
    ],
    closingParagraphs: [
      "Nothing in these Terms excludes or limits liability that cannot legally be excluded or limited, including liability arising from Project Market's own unlawful conduct, fraud, negligence where liability cannot be excluded, or infringement of mandatory consumer rights.",
    ],
  },
  {
    id: 'customer-indemnification',
    title: '14. CUSTOMER INDEMNIFICATION',
    paragraphs: [
      'To the extent permitted by law, customers agree to be responsible for claims, losses, and reasonable expenses arising directly from:',
    ],
    bullets: [
      "Their submission of content that infringes another person's rights.",
      'Their unauthorised use or distribution of delivered documents.',
      'Their fraudulent, unlawful, or misleading instructions.',
      'Their breach of these Terms.',
    ],
    closingParagraphs: [
      "This obligation applies only to the extent the relevant claim results from the customer's own acts or omissions.",
      'It does not protect Project Market against liability for its own unlawful conduct or obligations that cannot legally be transferred to customers.',
    ],
  },
  {
    id: 'privacy-and-data',
    title: '15. PRIVACY AND CUSTOMER DATA',
    paragraphs: [
      'Project Market may collect and process customer information necessary for registration, order management, payment verification, communication, document preparation, and delivery.',
      "Customer information will be handled according to the website's Privacy Policy and applicable data protection laws.",
      'Project Market will not intentionally request unnecessary sensitive personal information.',
      'Customers should not upload passwords, banking credentials, UPI PINs, OTPs, or unrelated confidential information.',
      'Project Market will take reasonable measures to protect customer information and restrict unauthorised access.',
    ],
  },
  {
    id: 'third-party-services',
    title: '16. THIRD-PARTY SERVICES',
    paragraphs: [
      'The website may use third-party services such as payment gateways, hosting providers, email services, and storage platforms.',
      'These services may operate under their own terms, privacy policies, and security practices.',
      'Project Market is not responsible for independent failures of third-party services beyond its reasonable control, subject to applicable law.',
    ],
  },
  {
    id: 'service-suspension',
    title: '17. SERVICE SUSPENSION AND TERMINATION',
    paragraphs: [
      'Project Market may restrict, suspend, or terminate access to its services where a customer:',
    ],
    bullets: [
      'Provides false or fraudulent information.',
      'Attempts payment fraud.',
      'Submits unlawful or infringing material.',
      'Misuses the website or its services.',
      'Violates these Terms.',
      'Creates a reasonable legal, security, or operational risk.',
    ],
    closingParagraphs: [
      'Any action will be subject to applicable law and any mandatory customer rights.',
    ],
  },
  {
    id: 'website-availability',
    title: '18. WEBSITE AVAILABILITY AND CHANGES',
    paragraphs: [
      'Project Market may update, modify, suspend, or discontinue website features, services, pricing, or operational procedures.',
      'Reasonable efforts may be made to communicate material changes where appropriate.',
      'Project Market does not guarantee uninterrupted website availability.',
      'Changes to these Terms will be published on the website with an updated effective date. Continued use after applicable changes take effect constitutes acceptance where legally valid.',
    ],
  },
  {
    id: 'governing-law',
    title: '19. GOVERNING LAW AND DISPUTES',
    paragraphs: [
      'These Terms are governed by the laws of India.',
      'Disputes will be addressed through appropriate communication and resolution procedures, subject to the jurisdiction of competent courts and the rights of consumers under applicable Indian law.',
      'Nothing in this section prevents a customer from exercising a statutory right to approach an appropriate consumer authority or dispute-resolution forum.',
    ],
  },
  {
    id: 'contact-and-support',
    title: '20. CONTACT AND SUPPORT',
    paragraphs: [
      'For order enquiries, corrections, complaints, cancellation requests, or copyright concerns, customers should use the official contact details displayed on the Project Market website.',
      'Customers should include their order ID and relevant supporting information wherever applicable.',
    ],
  },
  {
    id: 'final-declaration',
    title: '21. FINAL CUSTOMER DECLARATION',
    paragraphs: [
      'By registering, placing an order, or completing payment, you confirm that:',
    ],
    bullets: [
      'You have read and understood these Terms & Conditions.',
      'The information you submit is accurate to the best of your knowledge.',
      'You own or have permission to use the materials you provide.',
      'You will not use Project Market for copyright infringement, plagiarism, fraud, or unlawful activities.',
      'You understand that Project Market does not independently verify every fact, reference, or third-party material.',
      'You understand the manual production and digital delivery process.',
      'You understand the no-change-of-mind refund policy and its legally required exceptions.',
      'You agree to comply with applicable laws and institutional rules.',
    ],
  },
];
