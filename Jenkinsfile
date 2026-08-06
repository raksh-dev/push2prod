pipeline {
    agent any

    // Fires when the GitHub webhook hits Jenkins (requires GitHub plugin)
    triggers {
        githubPush()
    }

    environment {
        APP_NAME        = 'cicd-demo-app'
        DOCKERHUB_USER  = 'your-dockerhub-username'          // <-- change me
        IMAGE_NAME      = "${DOCKERHUB_USER}/${APP_NAME}"
        IMAGE_TAG       = "${env.BUILD_NUMBER}"
        CONTAINER_NAME  = 'cicd-demo'
        APP_PORT        = '3000'

        // Jenkins credential IDs (create these in Manage Jenkins > Credentials)
        DOCKERHUB_CREDS = 'dockerhub-creds'                  // username/password
        DEPLOY_SSH_KEY  = 'deploy-vm-ssh'                    // SSH private key
        DEPLOY_HOST     = 'azureuser@YOUR_VM_PUBLIC_IP'      // <-- change me
    }

    options {
        timestamps()
        buildDiscarder(logRotator(numToKeepStr: '15'))
        timeout(time: 30, unit: 'MINUTES')
    }

    stages {

        stage('Checkout') {
            steps {
                echo '=== Checking out source code from GitHub ==='
                checkout scm
                sh 'git log -1 --oneline'
            }
        }

        stage('Build') {
            steps {
                echo '=== Installing dependencies / compiling ==='
                dir('app') {
                    sh 'npm ci'
                    sh 'npm run lint'
                }
            }
        }

        stage('Test') {
            steps {
                echo '=== Running unit & integration tests ==='
                dir('app') {
                    sh 'npm test'
                }
            }
            post {
                always {
                    junit allowEmptyResults: true,
                          testResults: 'app/test-results/junit.xml'
                }
            }
        }

        stage('Package') {
            steps {
                echo '=== Packaging application artifact ==='
                sh '''
                    mkdir -p dist
                    tar --exclude='app/node_modules' \
                        --exclude='app/test-results' \
                        -czf dist/${APP_NAME}-${BUILD_NUMBER}.tar.gz app/ Dockerfile
                '''
                archiveArtifacts artifacts: 'dist/*.tar.gz', fingerprint: true
            }
        }

        stage('Docker Build') {
            steps {
                echo '=== Building Docker image ==='
                sh """
                    docker build -t ${IMAGE_NAME}:${IMAGE_TAG} -t ${IMAGE_NAME}:latest .
                    docker images | grep ${APP_NAME} || true
                """
            }
        }

        stage('Push to Docker Hub') {   // BONUS
            steps {
                echo '=== Pushing image to Docker Hub ==='
                withCredentials([usernamePassword(
                    credentialsId: "${DOCKERHUB_CREDS}",
                    usernameVariable: 'DH_USER',
                    passwordVariable: 'DH_PASS'
                )]) {
                    sh '''
                        echo "$DH_PASS" | docker login -u "$DH_USER" --password-stdin
                        docker push ${IMAGE_NAME}:${IMAGE_TAG}
                        docker push ${IMAGE_NAME}:latest
                        docker logout
                    '''
                }
            }
        }

        stage('Approval') {             // BONUS: manual gate before deploy
            steps {
                timeout(time: 15, unit: 'MINUTES') {
                    input message: "Deploy build #${env.BUILD_NUMBER} to the VM?",
                          ok: 'Deploy'
                }
            }
        }

        stage('Deploy') {
            steps {
                echo '=== Deploying container to Linux VM ==='
                sshagent(credentials: ["${DEPLOY_SSH_KEY}"]) {
                    sh """
                        ssh -o StrictHostKeyChecking=no ${DEPLOY_HOST} '
                            docker pull ${IMAGE_NAME}:${IMAGE_TAG} &&
                            docker rm -f ${CONTAINER_NAME} 2>/dev/null || true &&
                            docker run -d \
                                --name ${CONTAINER_NAME} \
                                --restart unless-stopped \
                                -p 80:${APP_PORT} \
                                -e BUILD_NUMBER=${BUILD_NUMBER} \
                                ${IMAGE_NAME}:${IMAGE_TAG} &&
                            docker ps --filter name=${CONTAINER_NAME}
                        '
                    """
                }
            }
        }

        stage('Verify') {
            steps {
                echo '=== Smoke test: is the app reachable? ==='
                script {
                    def host = env.DEPLOY_HOST.split('@')[1]
                    sh """
                        sleep 5
                        curl -fsS http://${host}/health
                        echo 'Application is UP and reachable.'
                    """
                }
            }
        }
    }

    post {
        success {
            echo "✅ Pipeline #${env.BUILD_NUMBER} succeeded — app deployed."
        }
        failure {
            echo "❌ Pipeline #${env.BUILD_NUMBER} failed. Check the stage logs above."
        }
        always {
            sh 'docker image prune -f || true'
            cleanWs(deleteDirs: true, notFailBuild: true)
        }
    }
}
