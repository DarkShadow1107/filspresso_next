import React from "react";
import Link from "next/link";
import "../../styles/legal-pages.css";

const sections = [
	{
		id: "introduction",
		title: "Introduction",
		content: (
			<>
				<p>
					Filspresso (&quot;<strong>we</strong>&quot;, &quot;<strong>our</strong>&quot;, or &quot;<strong>us</strong>
					&quot;) operates the Filspresso website, mobile-optimised web application, and associated IoT services
					(collectively, the &quot;
					<strong>Service</strong>&quot;). This Privacy Policy explains how we collect, use, and protect your personal
					information when you use the Service.
				</p>
				<p>
					By using Filspresso, you agree to the practices described in this policy. If you disagree, please discontinue
					use and contact us to request deletion of any data we may hold.
				</p>
				<p>
					This policy is written to align with the EU General Data Protection Regulation (Regulation (EU) 2016/679, the
					&quot;<strong>GDPR</strong>&quot;) and explains the controller, legal bases, transfers and rights that apply to
					your data. It is a general description; where a specific feature gives you extra notice or asks for consent,
					that notice applies alongside this policy.
				</p>
				<p>
					<em>Last updated: December 10, 2026</em>
				</p>
			</>
		),
	},
	{
		id: "who-we-are",
		title: "Who We Are (Data Controller)",
		content: (
			<>
				<p>
					For the purposes of the GDPR and similar data-protection laws, <strong>Filspresso</strong> is the{" "}
					<strong>controller</strong> of the personal data described in this policy. That means we decide why and how the
					data is processed. References to &quot;we&quot;, &quot;us&quot; and &quot;our&quot; mean Filspresso as the
					operator of the Service.
				</p>
				<p>
					Privacy questions, requests and complaints can be sent to{" "}
					<a href="mailto:privacy@filspresso.com">privacy@filspresso.com</a>, which is our contact point for
					data-protection matters.
				</p>
				<p>
					This policy does not currently name a Data Protection Officer or an EU representative. Where the GDPR requires
					such an appointment, the relevant contact details will be published here and are available on request at{" "}
					<a href="mailto:privacy@filspresso.com">privacy@filspresso.com</a>.
				</p>
			</>
		),
	},
	{
		id: "information-we-collect",
		title: "Information We Collect",
		content: (
			<>
				<p>We may collect the following categories of data:</p>
				<ul>
					<li>
						<strong>Account data</strong> — username, email address, and hashed password when you register.
					</li>
					<li>
						<strong>Profile & preferences</strong> — name, saved payment methods (stored encrypted), and subscription
						tier.
					</li>
					<li>
						<strong>Order & transaction data</strong> — product orders, cart contents, and purchase history.
					</li>
					<li>
						<strong>IoT device data</strong> — if you pair an ESP32-based coffee machine, brew commands sent to the
						device and machine status messages are stored temporarily for reliability.
					</li>
					<li>
						<strong>Usage data</strong> — pages visited, features used, and approximate location derived from your IP
						address for analytics.
					</li>
					<li>
						<strong>Communications</strong> — messages sent through contact forms or support channels.
					</li>
				</ul>
				<p>
					For AI-specific data collected by Kafelot, see the <Link href="/kafelot-privacy">Kafelot Privacy page</Link>.
				</p>
			</>
		),
	},
	{
		id: "how-we-use",
		title: "How We Use Your Information",
		content: (
			<>
				<p>Your data is used to:</p>
				<ul>
					<li>Provide, personalise, and improve the Service.</li>
					<li>Process orders and subscriptions.</li>
					<li>Send transactional emails (order confirmations, subscription receipts).</li>
					<li>Communicate important updates or changes to the Service.</li>
					<li>Detect and prevent fraudulent or abusive activity.</li>
					<li>Comply with legal obligations.</li>
				</ul>
				<p>
					We do <strong>not</strong> sell your personal data to third parties. We do not use your data for targeted
					advertising through external ad networks.
				</p>
			</>
		),
	},
	{
		id: "legal-bases",
		title: "Legal Bases for Processing",
		content: (
			<>
				<p>
					Under the GDPR we need a legal basis for each processing activity. The table below summarises the bases we
					rely on; the exact basis depends on the feature you use and the context.
				</p>
				<table className="lp-table">
					<thead>
						<tr>
							<th>Processing</th>
							<th>Legal basis</th>
						</tr>
					</thead>
					<tbody>
						<tr>
							<td>
								Creating and managing your account, providing the Service, processing orders and subscriptions,
								pairing IoT devices, and generating the Kafelot responses you request
							</td>
							<td>
								Performance of a contract (Art. 6(1)(b)) or steps taken at your request before entering a contract
							</td>
						</tr>
						<tr>
							<td>Sending transactional emails (order confirmations, receipts) and important service notices</td>
							<td>Performance of a contract; legal obligation where notice is required</td>
						</tr>
						<tr>
							<td>
								Securing the Service, preventing fraud and abuse, enforcing usage limits, and keeping anonymous
								abuse-prevention records
							</td>
							<td>Our legitimate interests (Art. 6(1)(f)) in protecting users and the Service</td>
						</tr>
						<tr>
							<td>Understanding how the Service is used, diagnosing problems and improving features</td>
							<td>
								Our legitimate interests, or consent where the law requires it for the specific measurement
							</td>
						</tr>
						<tr>
							<td>Optional communications or features that are not needed to provide the Service</td>
							<td>Consent (Art. 6(1)(a)), which you can withdraw at any time</td>
						</tr>
						<tr>
							<td>Tax, accounting, responding to lawful requests and other legal obligations</td>
							<td>Legal obligation (Art. 6(1)(c))</td>
						</tr>
						<tr>
							<td>Establishing or defending legal claims</td>
							<td>Our legitimate interests or the exercise of legal claims</td>
						</tr>
					</tbody>
				</table>
				<p>
					Where we rely on legitimate interests, we balance those interests against your rights and expectations. You
					may object at any time (see <a href="#your-rights">Your Rights</a>). Where we rely on consent, you can withdraw
					it at any time without affecting processing that already took place.
				</p>
			</>
		),
	},
	{
		id: "cookies",
		title: "Cookies & Local Storage",
		content: (
			<>
				<p>
					The Filspresso website uses <strong>localStorage</strong> and session cookies to maintain your login state and
					preferences. No third-party tracking or advertising cookies are used.
				</p>
				<ul>
					<li>
						<code>auth_token</code> — your encrypted authentication token, required to stay logged in.
					</li>
					<li>
						<code>kafelot_fp</code> — an anonymous session identifier used by the Kafelot AI feature (see{" "}
						<Link href="/kafelot-privacy">Kafelot Privacy</Link>).
					</li>
				</ul>
				<p>
					You can clear all locally stored data through your browser settings at any time. Doing so will log you out of
					the Service.
				</p>
				<p>
					Strictly necessary storage (such as <code>auth_token</code>) is used to provide the Service you request and
					does not require consent. Any non-essential cookie or similar technology would be used only where you have
					given consent where the law requires it; we currently use none for advertising or cross-site tracking.
				</p>
			</>
		),
	},
	{
		id: "ai-processing",
		title: "AI Processing in Plain Language",
		content: (
			<>
				<p>
					Kafelot is an AI assistant. When you send a message, the text (and any image you attach, if your subscription
					allows it) is sent to our AI backend, where a model selected for your subscription generates a response. The
					model does not permanently store your messages, and we do not use your messages to train external AI models.
				</p>
				<p>
					If you are logged in, your conversation history is saved in our database so you can return to it, and you can
					delete individual chats or your whole history in the interface. If you are not logged in, we keep a sequential
					anonymous identifier together with your IP address and browser User-Agent string solely to enforce limits and
					prevent abuse.
				</p>
				<p>
					AI output can be inaccurate or incomplete. Kafelot&apos;s responses are informational and are not intended to
					be the basis for legal, medical, financial or safety-critical decisions. Please avoid sending sensitive
					personal data (such as health, belief or biometric data) unless it is necessary for your question.
				</p>
				<p>
					More detail is available on the <Link href="/kafelot-privacy">Kafelot Privacy page</Link>.
				</p>
			</>
		),
	},
	{
		id: "data-sharing",
		title: "Data Sharing",
		content: (
			<>
				<p>We only share data with third parties in the following limited circumstances:</p>
				<ul>
					<li>
						<strong>Service infrastructure</strong> — cloud hosting and database providers who process data on our
						behalf under strict data-processing agreements.
					</li>
					<li>
						<strong>Payment processors</strong> — encrypted card details passed to our payment provider; we do not
						store raw card numbers.
					</li>
					<li>
						<strong>Legal requirements</strong> — if required by law, court order, or to protect the rights and safety
						of Filspresso or its users.
					</li>
				</ul>
				<p>We never share your data for marketing purposes with third parties.</p>
			</>
		),
	},
	{
		id: "processors",
		title: "Processors & Sub-processors",
		content: (
			<>
				<p>
					We use service providers that process personal data on our behalf (as <strong>processors</strong>) and may
					engage further providers (<strong>sub-processors</strong>) for the same categories of work. They act on our
					documented instructions and are bound by data-processing terms.
				</p>
				<ul>
					<li>
						<strong>Hosting and infrastructure</strong> — servers, databases, storage and security services.
					</li>
					<li>
						<strong>Payments</strong> — payment providers that handle card details. We do not store raw card numbers.
					</li>
					<li>
						<strong>AI infrastructure</strong> — the backend that runs the Kafelot models and delivers responses.
					</li>
					<li>
						<strong>Communications and support</strong> — providers that help us send transactional email and handle
						support requests.
					</li>
				</ul>
				<p>
					The specific providers we use can change over time. You can ask for the current list of processors and
					sub-processors at <a href="mailto:privacy@filspresso.com">privacy@filspresso.com</a>. See also{" "}
					<a href="#data-sharing">Data Sharing</a>.
				</p>
			</>
		),
	},
	{
		id: "international-transfers",
		title: "International Transfers",
		content: (
			<>
				<p>
					Some of our service providers or their infrastructure may be located outside the European Economic Area
					(EEA), including in countries whose data-protection laws differ from those in the EU. Where personal data is
					transferred outside the EEA, we use a lawful transfer mechanism required by the GDPR and apply appropriate
					safeguards.
				</p>
				<p>
					Because our providers and deployment locations can change, we do not list every transfer mechanism in this
					policy. You can ask for information about the safeguards that apply to your data at{" "}
					<a href="mailto:privacy@filspresso.com">privacy@filspresso.com</a>.
				</p>
			</>
		),
	},
	{
		id: "data-security",
		title: "Data Security",
		content: (
			<>
				<p>
					We implement industry-standard security measures including encrypted connections (HTTPS), hashed passwords
					(bcrypt), encrypted storage of sensitive fields (AES-256), and regular security reviews.
				</p>
				<p>
					No system is perfectly secure. In the event of a data breach that affects your personal information, we will
					notify you as required by applicable law within 72 hours of becoming aware.
				</p>
			</>
		),
	},
	{
		id: "data-retention",
		title: "Data Retention",
		content: (
			<>
				<ul>
					<li>
						<strong>Account data</strong> — retained while your account is active. Deleted within 30 days of account
						closure on request.
					</li>
					<li>
						<strong>Order records</strong> — retained for 7 years to comply with financial and tax regulations.
					</li>
					<li>
						<strong>IoT command logs</strong> — automatically purged after 90 days.
					</li>
					<li>
						<strong>Analytics data</strong> — aggregated and anonymised after 12 months.
					</li>
				</ul>
				<p>
					Where no fixed period applies, we keep personal data only as long as needed for the purpose it was collected
					for, to comply with legal obligations, or to resolve disputes. Kafelot conversation history is kept until you
					delete it or your account is closed. You can ask about the retention period for a specific data category at{" "}
					<a href="mailto:privacy@filspresso.com">privacy@filspresso.com</a>.
				</p>
			</>
		),
	},
	{
		id: "your-rights",
		title: "Your Rights",
		content: (
			<>
				<p>
					Depending on your location, you may have rights under applicable data-protection law (e.g. GDPR, CCPA),
					including:
				</p>
				<ul>
					<li>
						<strong>Access</strong> — request a copy of all data we hold about you.
					</li>
					<li>
						<strong>Correction</strong> — request correction of inaccurate personal data.
					</li>
					<li>
						<strong>Deletion</strong> — request erasure of your personal data (&quot;right to be forgotten&quot;).
					</li>
					<li>
						<strong>Portability</strong> — receive your data in a structured, machine-readable format.
					</li>
					<li>
						<strong>Objection / restriction</strong> — object to or restrict certain processing activities.
					</li>
					<li>
						<strong>Withdraw consent</strong> — where processing is based on consent, withdraw it at any time.
					</li>
					<li>
						<strong>Lodge a complaint</strong> — complain to a supervisory authority (see below).
					</li>
				</ul>
				<p>
					To exercise any right, contact us at <a href="mailto:privacy@filspresso.com">privacy@filspresso.com</a>. We
					aim to respond within 30 days.
				</p>
				<p>
					If we rely on legitimate interests, you may object to that processing at any time. If we rely on consent, you
					may withdraw it at any time; this does not affect the lawfulness of processing carried out before the
					withdrawal. Kafelot is an informational assistant, and its responses are not decisions with legal or similarly
					significant effects about you.
				</p>
				<p>
					You also have the right to lodge a complaint with a supervisory authority, in particular in the EU Member State
					where you live or work, or where the alleged infringement took place. Given that our Terms are governed by
					Romanian law, the Romanian supervisory authority is the{" "}
					<strong>National Supervisory Authority for Personal Data Processing (ANSPDCP)</strong> (
					<a href="https://www.anspdcp.ro" target="_blank" rel="noopener noreferrer">
						anspdcp.ro
					</a>
					), but you may complain to any competent authority. We would appreciate the chance to address your concern
					first at <a href="mailto:privacy@filspresso.com">privacy@filspresso.com</a>.
				</p>
				<p>
					We may need to verify your identity before acting on a request. For complex or numerous requests, the law
					allows us to extend the 30-day response period by up to two further months, and we will explain why if we do.
				</p>
			</>
		),
	},
	{
		id: "contact",
		title: "Contact Us",
		content: (
			<>
				<p>If you have questions about this Privacy Policy or about your data, please contact:</p>
				<ul>
					<li>
						<strong>Email:</strong> <a href="mailto:privacy@filspresso.com">privacy@filspresso.com</a>
					</li>
				</ul>
			</>
		),
	},
	{
		id: "changes",
		title: "Changes to This Policy",
		content: (
			<>
				<p>
					We may update this policy from time to time. Significant changes will be communicated via in-app notification
					or email. Continued use of the Service after the effective date of any update constitutes acceptance.
				</p>
			</>
		),
	},
];

export default function PrivacyPolicyContent() {
	return (
		<main className="legal-page">
			<div className="lp-hero">
				<div className="lp-hero-inner">
					<div className="lp-hero-badge">Legal</div>
					<h1 className="lp-hero-title">Privacy Policy</h1>
					<p className="lp-hero-subtitle">
						How Filspresso collects, uses, and protects your personal information across our website and services.
					</p>
				</div>
			</div>

			<div className="lp-layout">
				<nav className="lp-toc" aria-label="Table of contents">
					<p className="lp-toc-label">On this page</p>
					<div className="lp-toc-list">
						{sections.map((s) => (
							<a key={s.id} className="lp-toc-link" href={`#${s.id}`}>
								{s.title}
							</a>
						))}
					</div>
				</nav>

				<article className="lp-content">
					{sections.map((s) => (
						<section key={s.id} id={s.id} className="lp-section">
							<h2 className="lp-section-title">{s.title}</h2>
							<div className="lp-section-body">{s.content}</div>
						</section>
					))}

					<div className="lp-back-link">
						<Link href="/">← Back to Filspresso</Link>
					</div>
				</article>
			</div>
		</main>
	);
}
