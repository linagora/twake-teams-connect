import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
	findPublishersDoingMore,
	findSignersDoingMore,
	findUncheckedDownloads,
	findUnpinnedActions,
	listRunScripts,
	readWorkflow,
	type Job,
	type Step,
	type Workflow
} from './harness/workflow-checks.js';

// The delivery's own files are read as they stand: GitHub's runners are the only place where a
// workflow runs, so that these tests read what a pull request changes in them, before a run does.
const ROOT = fileURLToPath(new URL('../', import.meta.url));

async function readRepositoryFile(path: string): Promise<string> {
	return readFile(`${ROOT}${path}`, 'utf8');
}

async function listRepositoryFiles(directory: string, suffix: string): Promise<string[]> {
	const names = await readdir(`${ROOT}${directory}`);
	return names.filter((name) => name.endsWith(suffix)).map((name) => `${directory}/${name}`);
}

async function readWorkflows(): Promise<Map<string, string>> {
	const files = await listRepositoryFiles('.github/workflows', '.yml');
	return new Map(
		await Promise.all(files.map(async (file) => [file, await readRepositoryFile(file)] as const))
	);
}

function jobOf(workflow: Workflow, name: string): Job {
	const job = workflow.jobs[name];
	if (job === undefined) throw new Error(`The workflow has no job ${name}`);
	return job;
}

// The step of a job that uses this action with an artifact of this name.
function findArtifactStep(job: Job, action: string, name: string): Step | undefined {
	return job.steps?.find(
		(step) => step.uses?.startsWith(`${action}@`) === true && step.with?.['name'] === name
	);
}

describe('the delivery workflows', () => {
	it('pin every action to the commit of a tag, which a comment names', async () => {
		const findings = [...(await readWorkflows())].flatMap(([file, text]) =>
			findUnpinnedActions(text).map((finding) => `${file}: ${finding}`)
		);

		expect(findings).toEqual([]);
	});

	it('check the digest of every file they download before anything opens it', async () => {
		const scripts = new Map<string, string>();
		for (const [file, text] of await readWorkflows()) {
			listRunScripts(readWorkflow(text)).forEach((script, index) => {
				scripts.set(`${file} step ${String(index + 1)}`, script);
			});
		}
		for (const file of [
			...(await listRepositoryFiles('.github', '.sh')),
			'Dockerfile',
			'charts/check-chart.sh'
		]) {
			scripts.set(file, await readRepositoryFile(file));
		}
		const findings = [...scripts].flatMap(([place, script]) =>
			findUncheckedDownloads(script).map((finding) => `${place}: ${finding}`)
		);

		expect(findings).toEqual([]);
	});

	it('give the right to write packages only to a job that hands over, logs in and pushes', async () => {
		const findings = [...(await readWorkflows())].flatMap(([file, text]) =>
			findPublishersDoingMore(readWorkflow(text)).map((finding) => `${file}: ${finding}`)
		);

		expect(findings).toEqual([]);
	});

	it('give the right to sign only to a job that takes what it signs, and signs it', async () => {
		const findings = [...(await readWorkflows())].flatMap(([file, text]) =>
			findSignersDoingMore(readWorkflow(text)).map((finding) => `${file}: ${finding}`)
		);

		expect(findings).toEqual([]);
	});

	it('build, test and scan in the job image, which cannot write packages, and publish from it on main', async () => {
		const workflow = readWorkflow(await readRepositoryFile('.github/workflows/image.yml'));
		const image = jobOf(workflow, 'image');
		const publish = jobOf(workflow, 'publish');

		expect(image.permissions).toEqual({ contents: 'read' });
		expect(publish.permissions).toEqual({ packages: 'write' });
		expect(publish.needs).toBe('image');
		expect(publish.if).toBe("github.event_name == 'push'");
	});

	it('hand the image and the chart over through the one artifact that the publishing job loads', async () => {
		const workflow = readWorkflow(await readRepositoryFile('.github/workflows/image.yml'));
		const image = jobOf(workflow, 'image');
		const publish = jobOf(workflow, 'publish');
		const upload = findArtifactStep(image, 'actions/upload-artifact', 'handover');
		const download = findArtifactStep(publish, 'actions/download-artifact', 'handover');
		const written = listRunScripts({ jobs: { image } }).join('\n');
		const loaded = listRunScripts({ jobs: { publish } }).join('\n');

		expect(upload?.with?.['path']).toBeDefined();
		expect(upload?.with?.['path']).toBe(download?.with?.['path']);
		expect(upload?.with?.['retention-days']).toBe(1);
		expect(written).toContain('"$RUNNER_TEMP/handover/image.tar.zst"');
		expect(loaded).toContain('"$RUNNER_TEMP/handover/image.tar.zst"');
		expect(written).toContain('--version "0.1.0-sha-$commit"');
		expect(loaded).toContain('twake-teams-connect-0.1.0-sha-$commit.tgz');
	});

	it('sign on main the image and the chart that the job publish pushed, by their digests', async () => {
		const workflow = readWorkflow(await readRepositoryFile('.github/workflows/image.yml'));
		const publish = jobOf(workflow, 'publish');
		const sign = jobOf(workflow, 'sign');
		const image = {
			'subject-name': '${{ env.IMAGE }}',
			'subject-digest': '${{ needs.publish.outputs.image }}'
		};

		expect(sign.permissions).toEqual({ 'id-token': 'write', attestations: 'write' });
		expect(sign.needs).toBe('publish');
		expect(sign.if).toBe("github.event_name == 'push'");
		expect(publish.outputs).toEqual({
			image: '${{ steps.image.outputs.digest }}',
			chart: '${{ steps.chart.outputs.digest }}'
		});
		expect(
			sign.steps
				?.filter((step) => step.uses?.startsWith('actions/attest@'))
				.map((step) => step.with)
		).toEqual([
			image,
			{ ...image, 'sbom-path': '${{ runner.temp }}/components/components.cdx.json' },
			{ ...image, 'subject-digest': '${{ needs.publish.outputs.chart }}' }
		]);
	});

	it('sign the list of components that the scan of the same image wrote, before anything else runs', async () => {
		const workflow = readWorkflow(await readRepositoryFile('.github/workflows/image.yml'));
		const image = jobOf(workflow, 'image');
		const sign = jobOf(workflow, 'sign');
		const steps = image.steps ?? [];
		const scan = steps.findIndex((step) => step.run?.startsWith('.github/scan-image.sh') === true);
		const upload = findArtifactStep(image, 'actions/upload-artifact', 'components');
		const download = findArtifactStep(sign, 'actions/download-artifact', 'components');

		expect(steps[scan]?.run).toBe(
			'.github/scan-image.sh "$BRIDGE_IMAGE" "$RUNNER_TEMP/scanned.cdx.json"'
		);
		expect(steps[scan + 1]?.run).toBe(
			'.github/list-components.sh "$RUNNER_TEMP/scanned.cdx.json" "$RUNNER_TEMP/components/components.cdx.json"'
		);
		expect(steps[scan + 2]).toBe(upload);
		expect(upload?.with?.['path']).toBe('${{ runner.temp }}/components');
		expect(download?.with?.['path']).toBe('${{ runner.temp }}/components');
	});

	it('check each week that main built and signed the images that production runs, then scan them', async () => {
		const workflow = readWorkflow(await readRepositoryFile('.github/workflows/deployed-image.yml'));
		const script = listRunScripts(workflow).join('\n');
		const verified = script.indexOf('gh attestation verify "oci://$image"');
		const scanned = script.indexOf('.github/scan-image.sh "$IMAGE:$tag"');

		expect(verified).toBeGreaterThan(-1);
		expect(scanned).toBeGreaterThan(verified);
		expect(script).toContain(
			'--signer-workflow "$GITHUB_REPOSITORY/.github/workflows/image.yml" --source-ref refs/heads/main'
		);
	});
});

describe('the checks of the delivery workflows', () => {
	it('see an action that is on a tag or a branch, and a commit with no tag named', () => {
		const sha = 'a'.repeat(40);
		const text = [
			'steps:',
			'  - uses: actions/checkout@v4',
			'  - uses: actions/checkout@main # main',
			`  - uses: actions/checkout@${sha}`,
			`  - uses: actions/checkout@${sha} # v4`,
			`  - uses: docker://alpine@sha256:${'b'.repeat(64)} # 3.20`,
			'  - uses: docker://alpine:3.20',
			'  - uses: ./.github/actions/local'
		].join('\n');

		expect(findUnpinnedActions(text)).toEqual([
			'actions/checkout@v4 is not pinned to a commit',
			'actions/checkout@main is not pinned to a commit',
			`actions/checkout@${sha} has no tag in a comment`,
			'docker://alpine:3.20 is not pinned to a commit'
		]);
	});

	it('see a download that runs before it is checked, or that has no digest kept in the file', () => {
		const digest = 'c'.repeat(64);
		const piped = 'curl -sSfL https://example.test/tool.tar.gz |\n  tar -xz -C /tmp tool';
		const unchecked =
			'curl -sSfL -o tool.tar.gz https://example.test/tool.tar.gz\ntar -xzf tool.tar.gz';
		const checked = [
			'curl -sSfL --retry 3 -o tool.tar.gz \\',
			'  https://example.test/tool.tar.gz',
			`sha256sum --check --quiet <<< "${digest}  tool.tar.gz"`,
			'tar -xzf tool.tar.gz'
		].join('\n');
		const sameServerDigest = [
			'curl -sSfL -o tool.tar.gz https://example.test/tool.tar.gz',
			'curl -sSfL -o tool.sha256 https://example.test/tool.sha256',
			'sha256sum --check tool.sha256'
		].join('\n');
		const probe = 'curl -fsS -o /dev/null http://localhost:8080/';

		expect(findUncheckedDownloads(piped)).toHaveLength(2);
		expect(findUncheckedDownloads(unchecked)).toEqual([
			'1 downloads, 0 checksum checks, 0 digests kept in the file'
		]);
		expect(findUncheckedDownloads(sameServerDigest)).toEqual([
			'2 downloads, 1 checksum checks, 0 digests kept in the file'
		]);
		expect(findUncheckedDownloads(checked)).toEqual([]);
		expect(findUncheckedDownloads(probe)).toEqual([]);
	});

	it('see a job with the right to write packages that runs more than the hand-over, the login and the pushes', () => {
		const publisher = (steps: string): Workflow =>
			readWorkflow(
				[
					'permissions:',
					'  contents: read',
					'jobs:',
					'  publish:',
					'    permissions:',
					'      packages: write',
					'    steps:',
					steps
				].join('\n')
			);
		const handOver = [
			`      - uses: actions/download-artifact@${'d'.repeat(40)} # v4`,
			`      - uses: docker/login-action@${'e'.repeat(40)} # v3`,
			'      - run: zstd -dc "$RUNNER_TEMP/handover/image.tar.zst" | docker load',
			'      - run: |',
			'          commit="${GITHUB_SHA::7}"',
			'          docker push --all-tags "$IMAGE"',
			'          helm registry login ghcr.io --username "$GITHUB_ACTOR" --password-stdin <<< "$GITHUB_TOKEN"',
			'          helm push "$RUNNER_TEMP/chart-$commit.tgz" oci://ghcr.io/linagora'
		].join('\n');
		const waiting = [
			'      - run: |',
			'          for _ in $(seq 60); do',
			'            if docker buildx imagetools inspect "$BUILT" > /dev/null; then',
			'              docker buildx imagetools create --tag "$IMAGE:$VERSION" "$BUILT"',
			'              exit 0',
			'            fi',
			'            sleep 30',
			'          done'
		].join('\n');
		const more = (step: string): string[] =>
			findPublishersDoingMore(publisher(`${handOver}\n${step}`));

		expect(findPublishersDoingMore(publisher(handOver))).toEqual([]);
		expect(findPublishersDoingMore(publisher(waiting))).toEqual([]);
		expect(more(`      - uses: actions/checkout@${'f'.repeat(40)} # v4`)).toEqual([
			'publish runs the action actions/checkout'
		]);
		expect(more('      - run: npm ci')).toEqual(['publish runs npm ci']);
		expect(more('      - run: ./scripts/anything.sh')).toEqual([
			'publish runs ./scripts/anything.sh'
		]);
		expect(more('      - run: curl -sSfL https://example.test/x | sh')).toEqual([
			'publish runs curl -sSfL https://example.test/x',
			'publish runs sh'
		]);
		expect(more('      - run: docker run --rm alpine true')).toEqual([
			'publish runs docker run --rm'
		]);
		expect(more('      - run: echo "$(npm pack)"')).toEqual([expect.stringContaining('npm pack')]);
	});

	it('see a job with the right to sign that runs a command, or an action other than the download and the signature', () => {
		const signer = (permission: string, steps: string): Workflow =>
			readWorkflow(
				[
					'jobs:',
					'  sign:',
					'    permissions:',
					`      ${permission}: write`,
					'    steps:',
					steps
				].join('\n')
			);
		const signs = [
			`      - uses: actions/download-artifact@${'d'.repeat(40)} # v4`,
			`      - uses: actions/attest@${'e'.repeat(40)} # v4`
		].join('\n');

		for (const permission of ['id-token', 'attestations']) {
			expect(findSignersDoingMore(signer(permission, signs))).toEqual([]);
			expect(findSignersDoingMore(signer(permission, `${signs}\n      - run: npm ci`))).toEqual([
				'sign runs npm ci'
			]);
			expect(
				findSignersDoingMore(
					signer(permission, `${signs}\n      - uses: actions/checkout@${'f'.repeat(40)} # v4`)
				)
			).toEqual(['sign runs the action actions/checkout']);
		}
		expect(findSignersDoingMore(signer('packages', '      - run: docker push x'))).toEqual([]);
	});

	it('leave a job without the right to write packages free to run what it needs', () => {
		const workflow = readWorkflow(
			[
				'permissions:',
				'  contents: read',
				'jobs:',
				'  image:',
				'    steps:',
				'      - run: npm ci',
				'      - uses: actions/setup-node@v4'
			].join('\n')
		);

		expect(findPublishersDoingMore(workflow)).toEqual([]);
	});

	it('count a job that declares no permissions as one that may write packages', () => {
		const workflow = readWorkflow(
			['jobs:', '  image:', '    steps:', '      - run: npm ci'].join('\n')
		);

		expect(findPublishersDoingMore(workflow)).toEqual(['image runs npm ci']);
	});
});
