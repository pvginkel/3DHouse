// Tests 3DHouse's backend and frontend in a Kubernetes Job, then builds the 3dhouse and 3dhouse-ui
// images and pins them into 3DHouseDeploy, which Argo CD syncs to prd.
//
// The images are built from the tree the suite passed on, so `latest` is tagged at build time and
// there is no promote stage.
//
// Controller config:
//   - Job: 3DHouse
//   - SCM: pvginkel/3DHouse, branch main
//   - Script Path: Jenkinsfile

library identifier: 'JenkinsPipelineUtils', changelog: false

pipeline {
    agent {
        kubernetes {
            inheritFrom 'jenkins-agent kaniko'
            yamlMergeStrategy merge()
            yaml podYaml(templates: ['k8s'])
        }
    }

    options {
        disableConcurrentBuilds(abortPrevious: true)
        skipDefaultCheckout()
        timeout(time: 60, unit: 'MINUTES')
        timestamps()
    }

    triggers {
        githubPush()
    }

    stages {
        stage('Checkout') {
            steps {
                checkout scm
            }
        }

        stage('Test') {
            steps {
                script {
                    // The services are containers in the Job's pod and start with the suite, so the
                    // suite runner waits for them (backend/scripts/wait-for-services.py).
                    // PostgreSQL is a sidecar so that both suites, pytest and Playwright, have a
                    // server to create and drop their databases on, at the default
                    // TEST_DATABASE_ADMIN_URL. Its major version is production's.
                    // S3 comes from a RustFS sidecar rather than shared storage: the backend's test
                    // fixtures abort without a real S3 API, and a throwaway bucket per run keeps
                    // builds from tripping over each other. The backend creates the bucket itself.
                    modernApp.test(
                        job: '3dhouse-validation',
                        install: 'uv sync --locked --no-dev',
                        run: 'uv run --no-sync',
                        suites: ['backend', 'frontend'],
                        services: [
                            [name: 'postgres', image: 'postgres:18-trixie', env: [
                                POSTGRES_PASSWORD: 'postgres',
                            ]],
                            [name: 's3storage', image: 'rustfs/rustfs:latest', env: [
                                RUSTFS_ACCESS_KEY: 's3storage',
                                RUSTFS_SECRET_KEY: 's3storage',
                            ]],
                        ],
                        env: [
                            // CI is the tst tier; under testing STAGE would default to local-tst.
                            STAGE: 'tst',
                            // The library fixes run-suite's flags, so the suite runner's pnpm store
                            // cache is switched on here instead of with --build-cache.
                            BUILD_CACHE: 'true',
                            S3_ENDPOINT_URL: 'http://localhost:9000',
                            S3_ACCESS_KEY_ID: 's3storage',
                            S3_SECRET_ACCESS_KEY: 's3storage',
                            S3_BUCKET_NAME: '3dhouse-validation',
                        ],
                        secrets: [],
                    )
                }
            }
        }

        stage('Build 3dhouse image') {
            steps {
                container('kaniko') {
                    script {
                        helmCharts.kaniko2(
                            dockerfile: 'backend/Dockerfile',
                            context: 'backend',
                            destinations: [
                                "registry:5000/3dhouse:${currentBuild.number}",
                                'registry:5000/3dhouse:latest',
                            ]
                        )
                    }
                }
            }
        }

        stage('Build 3dhouse-ui image') {
            steps {
                // The frontend shows the commit it was built from, and its build context holds no
                // .git to read it from.
                sh 'git rev-parse HEAD > frontend/git-rev'
                container('kaniko') {
                    script {
                        // The context is the repository's root, so that the image takes in the
                        // house, model/ (the root .dockerignore keeps the rest out).
                        helmCharts.kaniko2(
                            dockerfile: 'frontend/Dockerfile',
                            context: '.',
                            destinations: [
                                "registry:5000/3dhouse-ui:${currentBuild.number}",
                                'registry:5000/3dhouse-ui:latest',
                            ]
                        )
                    }
                }
            }
        }

        stage('Write image pins') {
            steps {
                container('k8s') {
                    script {
                        cicd.writeVersionPins(repo: 'pvginkel/3DHouseDeploy', pins: [
                            'config/prd/values.yaml': [
                                'images.threedhouse': ":${currentBuild.number}",
                                'images.threedhouseUI': ":${currentBuild.number}",
                            ],
                        ])
                    }
                }
            }
        }
    }
}
