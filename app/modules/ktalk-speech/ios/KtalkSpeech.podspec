Pod::Spec.new do |s|
  s.name           = 'KtalkSpeech'
  s.version        = '1.0.0'
  s.summary        = 'On-device recognition of ktalk voice messages'
  s.description    = s.summary
  s.license        = { :type => 'MIT' }
  s.author         = 'ktalk'
  s.homepage       = 'https://expo.dev'
  s.platform       = :ios, '16.4'
  s.source         = { :git => '' }
  s.static_framework = true
  s.source_files   = '**/*.swift'
  s.frameworks     = 'Speech'
  s.dependency 'ExpoModulesCore'
end
